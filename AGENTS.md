# Iron Fellowship & Crew Link: play-by-post edition

A play-by-post web app for Ironsworn-family games (Ironsworn, Starforged, Sundered Isles, custom rulesets): campaigns, chat, characters, adventures and a GM assistant.

- Stack: React, TypeScript and MUI on Vite; self-hosted Supabase (Postgres with RLS, edge functions, storage, realtime); Vitest and Playwright.
- The main branch is `prod`. Work on a branch, open a pull request, and merge when CI (GitHub Actions: static, smoke, live and browser tests) is green.
- Check before pushing: `npm run lint && npx tsc --noEmit && npx tsc --noEmit -p tsconfig.e2e.json && npm test && node --test "supabase/tests/*.test.mjs" "supabase/mailer/render.test.mjs"`
- The repository is public. Never commit a published game book, its text or images, or anything derived from one; test fixtures use invented content. Local notes go in `.work/`, which git ignores.
- Secrets come from the environment or a secret store, never from source or committed env files.
- Coding rules: `CODING_STANDARDS.md`. Domain terms: `GLOSSARY.md`. Decisions: `docs/adr/`.
