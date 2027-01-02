import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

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
 * Parallelism (ticket #1380). CI runs three workers. Most spec files
 * touch only rows they create themselves and run on any worker, but
 * two kinds share one thing across the whole stack copy and so run
 * one at a time, in the `shared-state` project (its `workers: 1`),
 * while the other workers carry on with the rest:
 *
 * - specs that script the shared stand-in model (`e2e/standIn.ts`,
 *   `e2e/fakeAssistantSpec.ts`, `e2e/setupSuite.ts`): the run has one
 *   stand-in, leased by one spec at a time (the lease itself keeps
 *   scripts apart even if this split were ever wrong);
 * - specs that copy a ruleset: a copy's name ("Copy of Starforged")
 *   is fixed by the copy flow, every signed-in person reads every
 *   ruleset, and these specs clear the name at start and end.
 *
 * `shared-state` is listed first on purpose: a project's tests are
 * handed to workers in project order, so listing it first puts its one
 * worker to work at once and the other two take the rest, instead of
 * the one-at-a-time tests all waiting until the end of the run.
 *
 * The files are found by what they use, so a new spec that scripts the
 * stand-in or copies a ruleset joins the right project without
 * touching this file.
 */
const SHARED_STATE_MARKERS: RegExp[] = [
  /from "\.\/(standIn|fakeAssistantSpec|setupSuite)"/,
  /from "\.\/ruleset(Copy|Assets)Helper"/,
  /Copy of /,
];
const e2eDir = fileURLToPath(new URL("./e2e", import.meta.url));
const sharedStateSpecs = readdirSync(e2eDir)
  .filter((file) => file.endsWith(".spec.ts"))
  .filter((file) => {
    const source = readFileSync(join(e2eDir, file), "utf8");
    return SHARED_STATE_MARKERS.some((marker) => marker.test(source));
  })
  .map((file) => `**/${file}`);
if (sharedStateSpecs.length === 0) {
  throw new Error(
    "playwright.config.ts: no spec uses the shared stand-in, so the shared-state project would be empty"
  );
}

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  timeout: 90_000,
  expect: {
    timeout: 15_000,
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
      name: "shared-state",
      testMatch: sharedStateSpecs,
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      testIgnore: sharedStateSpecs,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
