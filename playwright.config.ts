import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import {
  needsQuietStack,
  readSpecSources,
  usesStandIn,
} from "./e2e/specGroups";

/**
 * Browser tests for the campaign screen (spec #9), run against one real
 * local stack copy started from the Compose template plus its site
 * container -- the same copy the `live` job's behavior tests use.
 *
 * The stack is not started here: `npm run test:e2e` (supabase/tests/e2e.sh)
 * expects a copy already running and fails loudly when it is missing, so a
 * misconfigured run can never pass silently. In CI the `e2e` job in
 * .github/workflows/supabase-smoke.yml starts the copy first.
 *
 * Sessions are handed to the browser from Auth Admin API people (see
 * e2e/fixtures.ts), the same pattern as src/api-calls/testing/liveHarness.ts:
 * no mail server is involved.
 */
const siteUrl = process.env.E2E_SITE_URL ?? "http://localhost:8080";

/**
 * Parallelism (ticket #1380). CI runs three workers, and most spec files
 * run on any of them: each creates its own people and rows and reads only
 * those. The one thing every spec shares by design is the stand-in model:
 * the run has one, and a spec that scripts it (`e2e/standIn.ts`,
 * `e2e/fakeAssistantSpec.ts`, `e2e/setupSuite.ts`) holds it for the spec's
 * length. Those specs run one at a time in the `stand-in` project
 * (`workers: 1`) while the other workers carry on with the rest. The
 * stand-in's lease keeps scripts apart even if this split were ever wrong;
 * the split only keeps a worker from waiting on it.
 *
 * `stand-in` is listed first on purpose: a project's tests are handed to
 * workers in project order, so its one worker starts at once and the other
 * two take `start-first` and `chromium`, instead of its tests all waiting
 * until the end.
 *
 * `alone` holds the few specs that expect a list shared by every spec to
 * be empty (see `needsQuietStack`); the other projects depend on it, so it
 * runs first, by itself, a minute or so at the start.
 *
 * Files are found by what they import (`e2e/specGroups.ts`), so a new spec
 * that scripts the stand-in joins the right project without touching this
 * file. Specs that create rulesets share one more thing, every person's
 * rulesets and their creators' profiles; `deletePerson` in
 * `e2e/fixtures.ts` handles that one.
 */
const e2eDir = fileURLToPath(new URL("./e2e", import.meta.url));
const allSpecs = readSpecSources(e2eDir);
// A spec that expects a shared list empty runs by itself before the rest,
// while nothing else has rows in it (some specs leave an orphaned shared
// adventure behind when their person is deleted, so after them is too
// late); that wins over every other group.
const aloneSpecs = allSpecs
  .filter(({ source }) => needsQuietStack(source))
  .map(({ file }) => `**/${file}`);
const standInSpecs = allSpecs
  .filter(({ source }) => usesStandIn(source) && !needsQuietStack(source))
  .map(({ file }) => `**/${file}`);
// The longest spec file (its tests drive two or three signed-in browsers
// through live updates, about three minutes in all) goes to a worker
// first: a file runs on one worker from start to end, so left to the end
// of the queue it would run alone after every other file has finished.
// This only changes when it starts, never how it runs.
const startFirstSpecs = ["**/tokens.spec.ts"];
if (standInSpecs.length === 0) {
  throw new Error(
    "playwright.config.ts: no spec uses the shared stand-in, so the stand-in project would be empty"
  );
}

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  timeout: 90_000,
  expect: {
    // Three workers share one runner with the stack in CI, so a screen
    // that syncs through the stack can take twice as long there.
    timeout: process.env.CI ? 30_000 : 15_000,
  },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 3 : 1,
  globalSetup: "./e2e/globalSetup.ts",
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "./playwright-report" }],
    ["json", { outputFile: "./test-results/e2e-report.json" }],
  ],
  use: {
    baseURL: siteUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    {
      name: "stand-in",
      dependencies: ["alone"],
      testMatch: standInSpecs,
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "start-first",
      dependencies: ["alone"],
      testMatch: startFirstSpecs,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      dependencies: ["alone"],
      testIgnore: [...standInSpecs, ...startFirstSpecs, ...aloneSpecs],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // Runs first and alone: the other projects depend on it, so it holds
      // the stack by itself (its specs read lists the others write to).
      name: "alone",
      testMatch: aloneSpecs,
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
