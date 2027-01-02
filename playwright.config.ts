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
 * Parallelism (ticket #1380). CI runs three workers, and most spec
 * files run on any of them: each creates its own people and rows and
 * reads only those (the few places that list every person's rows, such
 * as the ruleset pickers, match a row by its own name). The exception
 * is the stand-in model: the run has one, and a spec that scripts it
 * (`e2e/standIn.ts`, `e2e/fakeAssistantSpec.ts`, `e2e/setupSuite.ts`)
 * holds it for the spec's length, so those specs run one at a time in
 * the `stand-in` project (its `workers: 1`) while the other workers
 * carry on with the rest. The stand-in's lease keeps scripts apart
 * even if this split were ever wrong; the split only keeps a worker
 * from waiting on it.
 *
 * `stand-in` is listed first on purpose: a project's tests are handed
 * to workers in project order, so listing it first puts its one worker
 * to work at once and the other two take the rest, instead of the
 * one-at-a-time tests all waiting until the end of the run.
 *
 * The files are found by what they use, so a new spec that scripts the
 * stand-in joins the right project without touching this file.
 */
const STAND_IN_MARKER = /from "\.\/(standIn|fakeAssistantSpec|setupSuite)"/;
const e2eDir = fileURLToPath(new URL("./e2e", import.meta.url));
const standInSpecs = readdirSync(e2eDir)
  .filter((file) => file.endsWith(".spec.ts"))
  .filter((file) => STAND_IN_MARKER.test(readFileSync(join(e2eDir, file), "utf8")))
  .map((file) => `**/${file}`);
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
      name: "stand-in",
      testMatch: standInSpecs,
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      testIgnore: standInSpecs,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
