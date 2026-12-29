#!/bin/sh
# Applies supabase/migrations/*.sql in filename order and records each file in
# supabase_migrations.applied, so `docker compose up` and upgrades are safe to
# repeat. Runs once per stack start inside the `migrate` service (see
# docker-compose.yml); the data services wait for it to finish successfully.
#
# Conventions for migration files (enforced by later tickets' schema work):
# - Name files <UTC timestamp>_<short-name>.sql, e.g. 20261112000000_campaigns.sql.
# - Every file must be safe to run once against an empty database. Wrap the
#   body in a transaction when a half-applied file must never persist.
# - Files may read deployment settings as psql variables passed on the PSQL
#   line below (e.g. CHAT_IMAGE_MAX_MB, defaulting here); keep the same
#   defaults as the example env file.
set -eu

: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD must be set}"
PGHOST=db
PGPORT="${POSTGRES_PORT:-5432}"
PGDATABASE="${POSTGRES_DB:-postgres}"
PGUSER=postgres
export PGHOST PGPORT PGDATABASE PGUSER
export PGPASSWORD="$POSTGRES_PASSWORD"

PSQL="psql -v ON_ERROR_STOP=1 -qAt -v CHAT_IMAGE_MAX_MB=${CHAT_IMAGE_MAX_MB:-10}"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-/migrations}"

$PSQL -c "CREATE SCHEMA IF NOT EXISTS supabase_migrations;" \
      -c "CREATE TABLE IF NOT EXISTS supabase_migrations.applied (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());"

pending=0
applied=0
for file in "$MIGRATIONS_DIR"/*.sql; do
  # Nullglob: the directory starts out empty, so skip the literal pattern.
  [ -e "$file" ] || continue
  name=$(basename "$file")
  if [ "$($PSQL -c "SELECT 1 FROM supabase_migrations.applied WHERE name = '$name';")" = "1" ]; then
    echo "migrate: already applied, skipping: $name"
    continue
  fi
  pending=$((pending + 1))
  echo "migrate: applying: $name"
  $PSQL -f "$file"
  $PSQL -c "INSERT INTO supabase_migrations.applied (name) VALUES ('$name');"
  applied=$((applied + 1))
done

# Chat image size (spec #9, ticket #118): one deployment setting,
# CHAT_IMAGE_MAX_MB (default 10 MB), drives both image bucket caps —
# chat-images and assistant-images — on every start (ticket #991).
# Migrations run once and applied files are skipped above, so a cap set
# only there would freeze at its first value while the site bakes the
# same setting into the composer cap at every build, and the two buckets
# could drift apart. Each stored cap is rewritten here and re-checked at
# once: the start fails when a bucket and the setting disagree, so the
# buckets and the client can never drift apart silently.
chat_image_max_mb="${CHAT_IMAGE_MAX_MB:-10}"
case "$chat_image_max_mb" in
  ''|*[!0-9]*|0*)
    echo "migrate: invalid CHAT_IMAGE_MAX_MB '${CHAT_IMAGE_MAX_MB:-}' (want a positive integer, megabytes)" >&2
    exit 1
    ;;
esac
chat_image_bytes=$((chat_image_max_mb * 1048576))
for bucket in chat-images assistant-images; do
  $PSQL -c "DO \$cap\$ BEGIN UPDATE storage.buckets SET public = false, file_size_limit = ${chat_image_bytes}, allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp'] WHERE id = '${bucket}'; IF NOT FOUND THEN INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('${bucket}', '${bucket}', false, ${chat_image_bytes}, ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp']); END IF; IF (SELECT file_size_limit FROM storage.buckets WHERE id = '${bucket}') IS DISTINCT FROM ${chat_image_bytes} THEN RAISE EXCEPTION '% bucket cap % bytes disagrees with CHAT_IMAGE_MAX_MB=%', '${bucket}', (SELECT file_size_limit FROM storage.buckets WHERE id = '${bucket}'), ${chat_image_max_mb}; END IF; END \$cap\$;"
  echo "migrate: ${bucket} cap is ${chat_image_bytes} bytes (CHAT_IMAGE_MAX_MB=${chat_image_max_mb})"
done

# Mounted ruleset sync (#291, decisions #272, #298, #305): the rulesets
# config mounted into this service at /config names at most one ruleset in
# its manifest. That ruleset joins the catalogue as a row holding only its
# id and name (creator null), upserted on every start. A row whose source
# is not 'mounted' is never changed, a manifest id matching a built-in is
# skipped with a log line, and the row is rewritten only when the name
# changed, so a restart sends no reload to open campaigns. No manifest, or
# a manifest naming no ruleset, syncs nothing; a row whose file has been
# removed stays. The manifest is embedded as a SQL string literal with its
# single quotes doubled, and parsed by Postgres, so its formatting and
# names need no other tool in this image. A bad manifest logs and skips
# rather than stopping the stack starting; a failed write is not a bad
# manifest, so it fails the start instead of leaving the picker empty.
mounted_manifest="${MOUNTED_RULESETS_MANIFEST:-/config/rulesets/manifest.json}"
if [ -f "$mounted_manifest" ]; then
  mounted_sql="$(mktemp)"
  {
    printf '%s\n' "DO \$mounted\$ DECLARE manifest_text text := '"
    sed "s/'/''/g" "$mounted_manifest"
    printf '%s\n' "';"
    cat <<'SQL'
  manifest_json jsonb;
  ref jsonb;
  rid text;
  rname text;
  existing_source text;
BEGIN
  BEGIN
    manifest_json := manifest_text::jsonb;
    ref := manifest_json -> 'ruleset';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'migrate: mounted ruleset skipped, bad manifest: %', SQLERRM;
    RETURN;
  END;
  IF ref IS NULL THEN
    RAISE NOTICE 'migrate: mounted rulesets manifest names no ruleset, nothing to sync';
    RETURN;
  END IF;
  IF to_regclass('public.rulesets') IS NULL THEN
    RAISE EXCEPTION 'migrate: mounted ruleset row not synced, rulesets table missing';
  END IF;
  rid := ref ->> 'id';
  rname := ref ->> 'name';
  IF ref ? 'replacesBase' THEN
    RAISE NOTICE 'migrate: mounted ruleset %: replacesBase ignored', rid;
  END IF;
  IF rid IS NULL OR rid !~ '^[a-z][a-z0-9_]*$' OR ref ->> 'type' IS DISTINCT FROM 'ruleset' OR rname IS NULL OR btrim(rname) = '' THEN
    RAISE NOTICE 'migrate: mounted ruleset skipped, invalid id, name or type in manifest';
    RETURN;
  END IF;
  SELECT source INTO existing_source FROM public.rulesets WHERE id = rid;
  IF existing_source = 'builtin' THEN
    RAISE NOTICE 'migrate: mounted ruleset % skipped, id matches a built-in ruleset', rid;
    RETURN;
  END IF;
  IF existing_source IS NOT NULL AND existing_source <> 'mounted' THEN
    RAISE NOTICE 'migrate: mounted ruleset % skipped, a % ruleset row already uses this id', rid, existing_source;
    RETURN;
  END IF;
  INSERT INTO public.rulesets (id, name, creator, source)
  VALUES (rid, rname, NULL, 'mounted')
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    WHERE public.rulesets.source = 'mounted'
      AND public.rulesets.name IS DISTINCT FROM EXCLUDED.name;
END $mounted$;
SQL
  } > "$mounted_sql"
  $PSQL -f "$mounted_sql"
  rm -f "$mounted_sql"
else
  echo "migrate: no mounted rulesets manifest at $mounted_manifest, mounted ruleset row not synced"
fi
echo "migrate: done, $applied of $pending pending migration(s) applied"
