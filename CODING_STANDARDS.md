# Coding standards

Read by the reviewer (`code-review`'s Standards section). Owned by this project.

Each rule is one line, names the incident that caused it, and becomes an
automated check wherever it can. Anything a linter already enforces doesn't
belong here.

<!-- - <rule> (incident: <ticket or PR>, <date>) -->

## Enforced by the verify command

Seeded at setup from `.eslintrc.cjs` and `tsconfig.json`. The linter and type
checker already enforce these, so a review only points at a finding the tool
missed; new rules go in the section below.

- No Firebase imports anywhere; data goes through the Supabase-backed data layer in `src/api-calls` (ESLint `no-restricted-imports`; incident: spec #11 removed Firebase).
- `@supabase/*` imports only in `src/api-calls/**`, `src/config/supabase.config.ts`, `e2e/**` and `playwright.config.ts`; other app code uses app-owned types from `src/api-calls/helpers.type.ts` (ESLint `no-restricted-imports`; incident: spec #11).
- No bare `console.error/warn/log/debug/info` in `src/**`, called or passed as a callback, computed form included; use `logError`/`logWarning` from `src/functions/errorReference.ts` (ESLint `no-restricted-syntax`; incident: ticket #176, PR #186 review).
- No bare `console.*` in `supabase/functions/**`; use `logServerError` from `supabase/functions/_shared/ai/log.ts`, which sanitizes and mints a reference (ESLint `no-restricted-syntax`; incident: ticket #183).
- No hand-built `(ref: …)` failure text in `src/**` or `supabase/functions/**`; build it with `withReference(message, ref)` from `src/components/shared/Conversation/conversationFailure.ts` (ESLint `no-restricted-syntax`; incident: #1259, ticket #1271).
- TypeScript `strict` mode, for app code (`tsconfig.json`) and browser tests (`tsconfig.e2e.json`).
- ESLint `eslint:recommended`, `@typescript-eslint/recommended`, `react/recommended` and `react-hooks/recommended`, with zero warnings allowed (`--max-warnings 0`).
- No runtime import cycle including a file under `src/api-calls/**` or `src/stores/**` (node test `supabase/tests/import-cycles.test.mjs` parses non-test `src` with the `typescript` package, skips type-only imports and fails on strongly connected groups touching the data layer or stores; incident: PR #471, ticket #469, 2026-12-09, shipped a world-mapping/Note-document cycle to prod, removed by #474).

## Project rules

<!-- - <rule> (incident: <ticket or PR>, <date>) -->
- A browser spec that reloads or opens a second page after editing a note first waits for the saved copy with `waitForSavedNoteText` in `e2e/fixtures.ts` (incident: PR #467 review, 2026-12-12).
- Copying an existing helper or block verbatim (or nearly) is Important, not advisory: cite the original and reuse it (incident: spec #247, #525).
- A new or changed database query filter is proven by a live test against the stack (a `*.live.test.ts` case), not only by a mocked client (incident: PR #514 round 2, 2026-12-13).
- A change that removes a start-up or site-wide source of state names every reader in its PR, with the loader that now feeds each reader and the test that drives it through its route (incident: #296 removed the start-up ruleset load and the home and character card pages of #522 went quietly wrong, 2026-12-16).
- A ticket that copies, imports or applies data into rows a screen reads is proved by a Playwright test that opens that screen as the role that sees it and asserts the visible value; reading the row back through the API does not count (incident: #700, #678, 2026-12-26).
