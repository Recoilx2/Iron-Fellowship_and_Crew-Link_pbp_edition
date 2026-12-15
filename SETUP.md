# Setup

The app runs on self-hosted Supabase from one Docker Compose template. There
are two ways to run it: the stack (the real deployment, and what CI tests) and
the local dev server (fast UI iteration against a stack copy).

## Prerequisites

- Node v18 and npm v10 (`nvm install` in the project root picks the pinned
  versions from `.nvmrc`)
- Docker with the Compose plugin (for the stack)
- Python 3, stdlib only (for the env-file generator)

## Run the stack

Everything below runs from `supabase/`. One stack copy serves every
ruleset: campaigns and lone characters pick their ruleset in the app, so
there is one set of data, accounts, ports and volumes to run.

```sh
cd supabase
cp .env.example .env   # then fill in every blank value,
                       # or generate a filled file:
python3 bin/gen-env.py
ENV_FILE=.env docker compose -p ironfellowship --env-file .env up -d
```

Check: `docker compose -p ironfellowship ps`; gateway at
`http://localhost:8000`, site at `http://localhost:8080`.
Stop the stack (`down` keeps the named volumes, so data survives restarts
and upgrades):

```sh
ENV_FILE=.env docker compose -p ironfellowship down
```

### Mail, sign-in and upgrades

- Sign-in is email magic links through your own mail server: set the `SMTP_*`
  values, `SITE_URL` and `API_EXTERNAL_URL` in the env file. To sign
  in from a local dev server (`npm run dev`), add its origin (for example
  `http://localhost:5173`) to `ADDITIONAL_REDIRECT_URLS` and restart.
- Database migrations in `supabase/migrations/` apply automatically on every
  start, each exactly once. Upgrading is pulling and restarting.
- Backups, restore, and admin work without the dashboard are documented in
  `supabase/README.md` (Backup and restore, Admin without the dashboard).

## Develop the site locally

```sh
npm ci
npm run dev
```

The dev server needs the stack's URL and anon key:

```sh
# .env.local (git-ignored, never commit)
VITE_SUPABASE_URL=http://localhost:8000
VITE_SUPABASE_ANON_KEY=<the stack's ANON_KEY from supabase/.env>
```

The deployed site container bakes in no game system — the one stack
serves every ruleset. Each campaign and lone character picks its
ruleset in the app, in local development as in production; there is no
site-wide system to switch.

## Verify

- `npm test` — unit and component tests (behavior tests skip without a stack)
- `npm run lint` — no backend imports outside the data layer
- `npx tsc --noEmit` — type check
- `npm run build` — production build of the site
- `supabase/tests/smoke.sh` — the one stack copy (needs Docker; also runs
  in CI on every pull request)

With that, you should be all set up and ready to develop locally!
