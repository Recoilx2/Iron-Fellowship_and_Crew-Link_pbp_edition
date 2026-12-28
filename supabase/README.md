# Self-hosted Supabase stack (one copy, every ruleset)

This directory is the Compose template from spec #11: Postgres, sign-in
(magic links over your own mail server), the data API, live updates, file
storage, the API gateway and the server-functions runtime. Start it once:
the one copy serves every ruleset, so campaigns and lone characters pick
their ruleset in the app.

No Firebase or Google dependency remains. If you only want the app's
dev workflow, see `SETUP.md` at the repo root; this file is for operators.

## Files

| Path | What it is |
|---|---|
| `docker-compose.yml` | The template. No fixed container or project names; everything comes from the env file. |
| `.env.example` | Every variable the template uses, with blank secrets. Copy to `.env` (git-ignored, never commit it) or generate it: `python3 bin/gen-env.py`. |
| `bin/gen-env.py` | Generates the filled env file: random passwords/keys, an RSA-3072 signing key pair (node does the crypto; see `bin/gen-keys.mjs`), RS256-minted API keys, gateway and site ports. |
| `envoy/` | Gateway config: static bootstrap, cluster table, and the route template rendered at boot. Studio/MCP/postgres-meta routes are removed (those services are dropped). |
| `db-init/` | First-boot database setup (roles, realtime schema, webhooks), vendored from upstream. Runs once per fresh volume. |
| `migrations/` | Your schema migrations; applied automatically on every start (see below). First schema: `profiles` (display names, owner-only access rules). |
| `migrate/apply.sh` | Applies `migrations/*.sql` in order, exactly once each. |
| `site/` | The site container: builds the site with no game system baked in (one image serves every ruleset; the site name and theme come from the served `site/config/site.json` at runtime) and serves it. |
| `functions/` | Server functions for the Edge Runtime. Placeholder 404 until later tickets add real functions. |
| `studio.docker-compose.yml` | Optional add-on: the admin dashboard + its metadata service, started temporarily (see Admin). |
| `mailer/` | Chat-post email worker: outbox to SMTP, with pure preference/rendering tests (see `mailer/README.md`). |
| `tests/smoke.sh` | Starts the one stack copy and checks every gateway route plus the site (serving the generic built-page defaults until the site config loads). Also runs in CI on every pull request. |

## Operator rulesets

The stack can mount Datasworn packages at runtime; the site reads
`/config/rulesets/manifest.json` on boot (no image rebuild). Point
`RULESETS_CONFIG_DIR` at a directory holding the manifest and its packages.
`manifest.json` lists `expansions` to add content and may name one `ruleset`;
that ruleset joins the catalogue instead of replacing the site's base, and
the `migrate` service (which mounts the same config) upserts its catalogue
row — id and name only, no creator — on every stack start. A manifest id
matching a built-in is skipped with a log line, and a row whose file has
been removed stays. A mounted expansion belongs to the ruleset named by
its own Datasworn `ruleset` field. Leftover `"replacesBase"` and
`"x-branding"` keys from the old replace-the-base mode are ignored with a
log line. A mounted ruleset's package can carry one optional extension
field:

- `"x-mechanics"`: `actionTotalCap`, `momentumBurn` (`enabled`, `min`, `max`,
  `startingValue`, `liftOnTie`, `negativeMomentumCancels`), `progressTracks`
  and `oracleThresholds` (odds to oracle ids).

Anything omitted keeps the ruleset setting's default. `site/config/` holds
the example config-file ruleset (`frontier`), the mounted expansion
fixture, and `site.json`, which names the site and its default theme
outside a campaign (`{"name": "Iron Fellowship", "theme": "sunset"}`):
edit that file to rename the site — the page title, app name and default
theme follow at start-up with no image rebuild. With no site config (or a
bad field) the site falls back to `Iron Fellowship` / Sunset. Bad packages
are logged and skipped, never fatal.

## Start and stop

Run everything from this directory:

```sh
cp .env.example .env   # then fill in every blank value, or generate it:
                       # python3 bin/gen-env.py
ENV_FILE=.env docker compose -p ironfellowship --env-file .env up -d
```

Check: `docker compose -p ironfellowship ps`, gateway at
`http://localhost:8000`, site at `http://localhost:8080`. Stop the stack:
`ENV_FILE=.env docker compose -p ironfellowship down` (volumes stay, so
data survives restarts and upgrades). The site image bakes in no game
system (and not its name or theme — those come from
`site/config/site.json` at runtime), so after pulling site changes
rebuild it:
`docker compose -p ironfellowship --env-file .env build site`.

Mail server settings (`SMTP_*`), the site URL players return to (`SITE_URL`)
and the gateway's public URL live in the same env file; magic links are
constructed from `API_EXTERNAL_URL`, which must be reachable by players'
browsers. To sign in from a local dev server (`npm run dev`), add its origin
to `ADDITIONAL_REDIRECT_URLS` (e.g. `http://localhost:5173`) and restart.

## Secrets

Every secret comes from the uncommitted env files (`supabase/.env` and its
two service-only companions): Postgres password, the JWT signing key pair
(`GOTRUE_JWT_KEYS` holds the private half; GoTrue alone signs with it) and
the API keys minted from it, Storage's static secret,
the realtime GCM key and (for the dashboard add-on) the meta crypto key.
`.env.example` ships with all of them blank. Realtime encrypts its stored
secrets with AES-256-GCM (`DB_ENC_KEY_GCM` + `DB_ENC_WRITE_GCM=true`); the
legacy ECB key is not set, so ECB is never used. Rotate a secret by editing
the env file and restarting (`up -d` recreates what changed); regenerating
the JWT key pair signs everyone out once.

## Migrations

`migrations/*.sql` run automatically on every start, in filename order, each
exactly once (tracked in `supabase_migrations.applied`), before the data
services boot. A failed file aborts the run so services never boot on a
half-migrated database. Upgrading is pulling and restarting. Name files
`<UTC timestamp>_<short-name>.sql` and never edit one that has already run;
see `migrations/README.md`.

## Live updates and presence

Shared data streams over `postgres_changes` with a 10-second reconcile; the
private topic families are authorized by the idempotent `realtime-auth/*.sql`
files, applied once at start-up after Realtime boots. Presence needs two
policies on `realtime.messages`: SELECT to join a private topic and INSERT to
`track()` on it. Without the INSERT policy the client still reports
SUBSCRIBED but silently refuses presence writes, so nobody sees anyone else.
Typing indicators use the `channel-posts:<channel id>` family; the
`presence.live.test.ts` stack test proves join, cross-member visibility and
leave events. No tenant flag is needed — presence is enabled per channel.

## Shared note editing

The Hocuspocus container (`hocuspocus/`, reached through the gateway at
`/hocuspocus/`) holds the live Yjs documents for shared notes.
Each document is one content row beside its note; the server reads the row
on first connect and writes it back within seconds, so solo edits survive
restarts. Connections carry the person's Supabase access token and are
checked against that note; unsharing (or deleting) a note closes the
connections of everyone who just lost access. See `hocuspocus/README.md`.
Memory is capped with `HOCUSPOCUS_MEMORY_LIMIT` (default 256m).

## Chat email notifications

Members opt in per channel (in the channel header) and can turn email off
entirely in User Settings. A new post queues one outbox row per eligible
reader; a small `mailer/` container drains it through the same `SMTP_*`
settings magic links use and links straight to the post. No preference row
means no email, the global switch wins over a channel opt-in, the author is
never mailed, and the database's access helpers keep private channels, DMs
and GM-only posts out of other readers' inboxes. The worker is off until
`EMAIL_NOTIFICATIONS_ENABLED=true`; see `mailer/README.md` for its settings.
The delivery path is exercised in CI against a fake SMTP server on the host
(`LIVE_SMTP_CAPTURE_PORT=2525` in the `live` job).

## GM assistant model proxy

The GM assistant (spec #10) reaches the model through the `gm-assistant`
server function, which proxies to one operator-configured OpenAI-compatible
endpoint and streams the reply back. Browsers never see the key: the function
holds it server-side, talks to the database only with the caller's own
access token, and every failure the browser sees is a generic message plus a
reference code (the detail stays in the function logs, never with the key).
CORS answers only the stack's own `SITE_URL` origin, and the system prompt
names the campaign's ruleset.

Configure it in the stack's env file (beside the other assistant
settings):

| Variable | What it is |
|---|---|
| `GM_ASSISTANT_ENDPOINT` | Base URL of the chat-completions API, e.g. `https://api.openai.com/v1`. Blank (the default) disables the assistant: it reports "not set up on this server". |
| `GM_ASSISTANT_API_KEY` | Server-side key, sent only to the endpoint. Never commit it, never log it. |
| `GM_ASSISTANT_ALLOWED_MODELS` | Optional comma-separated allow-list of model ids; blank means every model the endpoint lists. |
| `GM_ASSISTANT_IMAGE_MODELS` | Optional comma-separated allow-listed model ids that take images in the builder (ticket #382); blank means no model takes images, so a message with a ticked image is refused asking the creator to pick one that does. Marked models show "(images)" in the builder's model picker. |
| `GM_ASSISTANT_TOOL_MODELS` | Optional comma-separated allow-listed model ids that take tools in the GM assistant (ticket #410); blank means every allowed model takes tools, as before. When set, a model outside the list is offered no tools: its replies fall back to the GM's pinned context alone and start with a notice that the model can't look things up or propose changes. The models route carries the mark as `supports_tools`. |
| `GM_ASSISTANT_CONTEXT_TOKENS` | Fallback context size for models whose listing reports none (OpenRouter reports `context_length` per model); blank means 8192. The settings screen uses these sizes for its too-big warning. |

After changing any of these, restart the stack (`up -d`) so the functions
container picks them up.

Examples:

- **OpenAI:** endpoint `https://api.openai.com/v1`, key `sk-...`, allow-list
  e.g. `gpt-4o-mini`.
- **OpenRouter:** endpoint `https://openrouter.ai/api/v1`, key `sk-or-v1-...`.
  Model ids are the OpenRouter slugs, and each model reports its own context
  size.
- **Local Ollama:** run `ollama serve` on the host and pull a model
  (`ollama pull llama3.1`), then set the endpoint to
  `http://host.docker.internal:11434/v1`; no key is needed (the proxy sends
  no credentials when the key is blank). Model ids are the Ollama names
  (`llama3.1`), and they use the fallback context size above because
  Ollama's model list reports none.

## Backup and restore

Back up the stack:

```sh
# Full database dump (schema, auth users, storage metadata, app data):
ENV_FILE=.env docker compose -p ironfellowship exec -T db \
  pg_dump -U postgres postgres > stack-$(date +%F).sql

# Uploaded files live in the named volume ironfellowship_storage-data:
docker run --rm -v ironfellowship_storage-data:/data -v "$PWD":/backup \
  alpine tar czf /backup/stack-storage-$(date +%F).tgz -C /data .
```

Restore into a fresh stack (down first so nothing writes mid-restore):

```sh
ENV_FILE=.env docker compose -p ironfellowship down
docker volume rm ironfellowship_db-data ironfellowship_storage-data
ENV_FILE=.env docker compose -p ironfellowship up -d db
cat stack-2026-11-12.sql | \
  ENV_FILE=.env docker compose -p ironfellowship exec -T db \
  psql -U postgres postgres
docker run --rm -v ironfellowship_storage-data:/data -v "$PWD":/backup \
  alpine tar xzf /backup/stack-storage-2026-11-12.tgz -C /data
ENV_FILE=.env docker compose -p ironfellowship up -d
```

Keep all three env files with the backup (the main one, the GoTrue-only
one, the Storage-only one): without the same private JWT signing
key (`GOTRUE_JWT_KEYS`, in the GoTrue-only file) old session tokens stop
verifying — a re-generated key pair signs everyone out once — and without
`REALTIME_DB_ENC_KEY_GCM` realtime cannot decrypt its stored secrets.

## Admin without the dashboard

The base stack has no admin UI. For SQL and user work, open `psql` on the
stack:

```sh
ENV_FILE=.env docker compose -p ironfellowship exec db psql -U postgres
```

For a visual UI, start the dashboard temporarily from the add-on file (needs
`PG_META_CRYPTO_KEY` set in the env file):

```sh
ENV_FILE=.env docker compose -p ironfellowship --env-file .env \
  -f docker-compose.yml -f studio.docker-compose.yml up -d studio
# browse http://localhost:3000, then stop it again:
ENV_FILE=.env docker compose -p ironfellowship --env-file .env \
  -f docker-compose.yml -f studio.docker-compose.yml stop studio meta
```

Logs: `docker compose -p ironfellowship logs -f <service>`.

## Resources

Planning budget is about 2 GB RAM (one Postgres instance and one realtime
server dominate), with the functions memory ceiling lowered to 512 MB
(`FUNCTIONS_MEMORY_LIMIT`). Confirm on your host with
`docker stats --no-stream` idle and during a game session.
