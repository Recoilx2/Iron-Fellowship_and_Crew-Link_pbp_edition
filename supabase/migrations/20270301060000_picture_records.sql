-- Picture library records (#813, spec #708): every adventure gets a
-- picture library -- maps, portraits, handouts and lore pictures,
-- captioned, tagged, found by words and hidden until revealed. This
-- file adds the records only; the bucket and its file rules, the
-- uploads and the world save function arrive in later tickets. One
-- row per picture file on each side: the file's storage name and
-- preview name, its SHA-256 digest, original file name and package
-- path, mime type, size, width and height, a caption of at most
-- 2,000 characters, tags, a kind, the shared_with_players flag every
-- other kind uses (default false: a picture is hidden until
-- revealed) and the creation time. Storage names follow the agreed
-- shapes playsets/<adventure id>/<digest>.<ext> and
-- worlds/<world id>/<digest>.<ext>, previews <digest>-preview.jpg
-- beside them.
--
-- Search: search_vector is a generated full-text column over the
-- original file name, the caption and the tags, GIN-indexed, so the
-- data API's full-text filter finds records by word prefix ("harb"
-- finds "Saltmere harbour") through the usual row rules.
--
-- Access (decision #358 for adventures, ADR 0002 for worlds):
-- adventure records are the adventure creator's alone, reads and
-- writes, and a row check keeps each record's storage and preview
-- names inside that adventure's own playsets/<adventure id>/ folder
-- -- a record naming another adventure's folder is refused (23514).
-- World records have no client insert or update rule at all: only
-- owner-run database functions write them (the start function's
-- copy now; Reveal, Hide and the world save function in later
-- tickets). A world's GMs read every row and may delete rows
-- directly; members of a campaign linked to the world read only
-- revealed rows (private.is_world_gm / private.is_world_viewer, the
-- existing world-table helpers). Signed out, nothing is readable or
-- writable: no grant or policy names the anon role.
--
-- Copy at start (#799's step list): private.copy_playset_pictures
-- runs at position 10, before places, copying each adventure record
-- into the new world under the deterministic copy id (kind
-- 'picture'), keeping the storage name (the file stays with the
-- adventure), caption, tags, kind and hidden flag.
--
-- Live updates (#800's registry): world_pictures registers with the
-- players_see_revealed rule -- revealed rows publish to players,
-- every row to GMs, and a row hidden again leaves the shared topic
-- at once by key (ADR 0002: not even the id of a hidden row reaches
-- a player).
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the playsets and worlds
-- tables, the copy-step list and the broadcast registry; the
-- guards below keep it safe to re-run by hand. Applied migrations
-- are never edited.

BEGIN;

-- Joins a record's tags for its full-text column. array_to_string
-- cannot serve inside a generated column (it is STABLE, not
-- IMMUTABLE: it calls the element type's output function), so this
-- pure concatenation is declared IMMUTABLE instead; it reads and
-- writes nothing, so the declaration is true.
DROP FUNCTION IF EXISTS private.picture_tags_to_text(text[]);

CREATE FUNCTION private.picture_tags_to_text(picture_tags text[])
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  result text := '';
  tag text;
BEGIN
  FOREACH tag IN ARRAY picture_tags LOOP
    result := result || ' ' || tag;
  END LOOP;
  RETURN result;
END;
$$;

CREATE TABLE IF NOT EXISTS public.playset_pictures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  storage_name text NOT NULL,
  preview_name text NULL,
  digest text NOT NULL,
  original_file_name text NOT NULL DEFAULT '',
  package_path text NOT NULL DEFAULT '',
  mime_type text NOT NULL DEFAULT '',
  size_bytes bigint NOT NULL DEFAULT 0,
  width integer NULL,
  height integer NULL,
  caption text NOT NULL DEFAULT '',
  tags text[] NOT NULL DEFAULT '{}',
  kind text NOT NULL DEFAULT 'other',
  shared_with_players boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(original_file_name, '') || ' ' || caption || ' ' || private.picture_tags_to_text(tags))) STORED,
  CONSTRAINT playset_pictures_digest_once UNIQUE (playset_id, digest),
  CONSTRAINT playset_pictures_digest_sha256 CHECK (digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT playset_pictures_caption_bounded CHECK (char_length(caption) <= 2000),
  CONSTRAINT playset_pictures_kind_known CHECK (kind IN ('map', 'portrait', 'handout', 'lore', 'scene', 'other')),
  CONSTRAINT playset_pictures_size_sane CHECK (size_bytes >= 0),
  CONSTRAINT playset_pictures_in_own_folder CHECK (
    starts_with(storage_name, 'playsets/' || playset_id || '/')
    AND substring(storage_name FROM char_length('playsets/' || playset_id || '/') + 1) NOT LIKE '%/%'
    AND (
      preview_name IS NULL
      OR (
        starts_with(preview_name, 'playsets/' || playset_id || '/')
        AND substring(preview_name FROM char_length('playsets/' || playset_id || '/') + 1) NOT LIKE '%/%'
      )
    )
  )
);

CREATE INDEX IF NOT EXISTS playset_pictures_by_playset
  ON public.playset_pictures (playset_id, created_at);

CREATE INDEX IF NOT EXISTS playset_pictures_search
  ON public.playset_pictures USING gin (search_vector);

ALTER TABLE public.playset_pictures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_pictures_select_creator" ON public.playset_pictures;
CREATE POLICY "playset_pictures_select_creator" ON public.playset_pictures
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_pictures_insert_creator" ON public.playset_pictures;
CREATE POLICY "playset_pictures_insert_creator" ON public.playset_pictures
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_pictures_update_creator" ON public.playset_pictures;
CREATE POLICY "playset_pictures_update_creator" ON public.playset_pictures
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_pictures_delete_creator" ON public.playset_pictures;
CREATE POLICY "playset_pictures_delete_creator" ON public.playset_pictures
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_pictures TO authenticated;

-- A picture record never moves adventures by a direct update: its
-- storage name names its adventure's folder, so a moved record
-- would point at the wrong folder's files.
CREATE OR REPLACE FUNCTION private.reject_playset_picture_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset picture cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_pictures_playset_immutable ON public.playset_pictures;
CREATE TRIGGER playset_pictures_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_pictures
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_picture_playset_change();

CREATE TABLE IF NOT EXISTS public.world_pictures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES public.worlds (id) ON DELETE CASCADE,
  storage_name text NOT NULL,
  preview_name text NULL,
  digest text NOT NULL,
  original_file_name text NOT NULL DEFAULT '',
  package_path text NOT NULL DEFAULT '',
  mime_type text NOT NULL DEFAULT '',
  size_bytes bigint NOT NULL DEFAULT 0,
  width integer NULL,
  height integer NULL,
  caption text NOT NULL DEFAULT '',
  tags text[] NOT NULL DEFAULT '{}',
  kind text NOT NULL DEFAULT 'other',
  shared_with_players boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(original_file_name, '') || ' ' || caption || ' ' || private.picture_tags_to_text(tags))) STORED,
  CONSTRAINT world_pictures_digest_once UNIQUE (world_id, digest),
  CONSTRAINT world_pictures_digest_sha256 CHECK (digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT world_pictures_caption_bounded CHECK (char_length(caption) <= 2000),
  CONSTRAINT world_pictures_kind_known CHECK (kind IN ('map', 'portrait', 'handout', 'lore', 'scene', 'other')),
  CONSTRAINT world_pictures_size_sane CHECK (size_bytes >= 0)
);

CREATE INDEX IF NOT EXISTS world_pictures_by_world
  ON public.world_pictures (world_id, created_at);

CREATE INDEX IF NOT EXISTS world_pictures_search
  ON public.world_pictures USING gin (search_vector);

ALTER TABLE public.world_pictures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_pictures_select_gm_or_revealed" ON public.world_pictures;
CREATE POLICY "world_pictures_select_gm_or_revealed" ON public.world_pictures
  FOR SELECT TO authenticated USING (
    private.is_world_gm(world_id)
    OR (shared_with_players AND private.is_world_viewer(world_id))
  );

DROP POLICY IF EXISTS "world_pictures_delete_gm" ON public.world_pictures;
CREATE POLICY "world_pictures_delete_gm" ON public.world_pictures
  FOR DELETE TO authenticated USING (
    private.is_world_gm(world_id)
  );

GRANT SELECT, DELETE ON public.world_pictures TO authenticated;

-- A world picture never moves worlds by a direct update.
CREATE OR REPLACE FUNCTION private.reject_world_picture_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.world_id IS DISTINCT FROM NEW.world_id THEN
    RAISE EXCEPTION 'a world picture cannot move to another world' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_pictures_world_immutable ON public.world_pictures;
CREATE TRIGGER world_pictures_world_immutable
  BEFORE UPDATE OF world_id ON public.world_pictures
  FOR EACH ROW EXECUTE FUNCTION private.reject_world_picture_world_change();

-- Live updates through the registry (#800): revealed rows to
-- players, every row to GMs, a row hidden again dropped for players
-- by key at once.
INSERT INTO private.world_broadcast_registry (table_name, family, rule) VALUES
  ('world_pictures', 'pictures', 'players_see_revealed')
ON CONFLICT (table_name) DO UPDATE
  SET family = EXCLUDED.family, rule = EXCLUDED.rule;

DROP TRIGGER IF EXISTS realtime_broadcast_world_pictures ON public.world_pictures;
CREATE TRIGGER realtime_broadcast_world_pictures
  AFTER INSERT OR UPDATE OR DELETE ON public.world_pictures
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('pictures', 'players_see_revealed');

-- The start copy (#799's step list, position 10): every adventure
-- record into the new world under its deterministic picture id,
-- storage name, preview name, caption, tags, kind and hidden flag
-- kept. Private with no grants, like the other copy functions: the
-- caller check stays in the start function, which has already
-- refused a signed-out caller before any step runs, and the copies
-- execute only inside its definer context.
DROP FUNCTION IF EXISTS private.copy_playset_pictures(text, uuid);

CREATE FUNCTION private.copy_playset_pictures(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_pictures (
    id, world_id, storage_name, preview_name, digest,
    original_file_name, package_path, mime_type, size_bytes,
    width, height, caption, tags, kind, shared_with_players
  )
  SELECT
    private.playset_copy_id(new_world_id, 'picture', src.id),
    new_world_id,
    src.storage_name,
    src.preview_name,
    src.digest,
    src.original_file_name,
    src.package_path,
    src.mime_type,
    src.size_bytes,
    src.width,
    src.height,
    src.caption,
    src.tags,
    src.kind,
    src.shared_with_players
    FROM public.playset_pictures src
   WHERE src.playset_id = pid;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_pictures(text, uuid) FROM PUBLIC, anon, authenticated;

INSERT INTO private.playset_copy_steps (position, kind, function_name) VALUES
  (10, 'pictures', 'copy_playset_pictures')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

COMMIT;
