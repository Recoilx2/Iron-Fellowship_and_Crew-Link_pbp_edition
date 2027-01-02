import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { holdsStandIn, MODEL_CALL_URL } from "./standIn";

/**
 * The shared browser-test fixture (ticket #532, incident #296/#522).
 *
 * #296 removed the site-wide start-up ruleset load and two pages that read
 * rules with none loaded went quietly wrong: nothing failed, because the
 * reads fell back silently. So every browser test fails here when a page
 * it drives logs a console error or throws a page error -- including
 * `logError` lines, which reach the console as errors. Pages from the
 * test's own browser contexts (`browser.newContext()`, the multi-person
 * specs) are watched too, not just the fixture `page`: the wrapper below
 * is installed for the length of the test and removed afterwards.
 *
 * The fixture also fails a test whose browser calls the model server
 * without the spec holding the shared stand-in (ticket #1380), so a spec
 * that opens the builder or the assistant panel cannot be answered from
 * another spec's script.
 *
 * A console error that predates this fixture and is not the app logging
 * a failure under test may be allowlisted below, pattern plus reason;
 * fix none here (ticket #532). Page errors are never allowlisted.
 *
 * A test that provokes an error on purpose (a refusal it asserts, a
 * failure it forces) declares it for itself with `test.use({
 * allowedConsoleErrors: { errors: [...] } })` inside its own `test.describe`
 * (ticket #714): the same pattern plus reason, but it covers only
 * that block, so the guard stays strict for every other spec.
 */
interface AllowedConsoleError {
  pattern: RegExp;
  reason: string;
}

const ALLOWED_CONSOLE_ERRORS: AllowedConsoleError[] = [
  {
    // The browser's own network log, not an app logError line: Chromium
    // reports every non-2xx load as a console error.
    pattern: /^Failed to load resource: the server responded with a status of 409 \(/,
    reason:
      "the rulesets spec clicks Delete on an in-use ruleset and asserts the refusal the server answers 409; the browser logs that refused request",
  },
  {
    pattern: /^Failed to load resource: the server responded with a status of 403 \(/,
    reason:
      "the world-item-notes spec's player-side read is refused 403 for the GM-held part of an NPC's notes while the public notes under test read fine; the browser logs the refused request",
  },
  {
    pattern: /^Failed to load resource: the server responded with a status of 503 \(/,
    reason:
      "the campaign-outline spec opens the Outline tab in two browsers and the stack copy answers a load that screen makes with 503; the browser logs the failed resource while the outline sync under test passes",
  },
  {
    pattern:
      /^useListenToCharacter \{[^}]*CHANNEL_ERROR: Unauthorized/,
    reason:
      "the standalone character card page's realtime listen (useListenToCharacter) is answered Unauthorized outside a campaign; the card renders from its load, so the #522 spec stays green on what it asserts",
  },
];

function isAllowedConsoleError(text: string): boolean {
  return ALLOWED_CONSOLE_ERRORS.some(({ pattern }) => pattern.test(text));
}

export const test = base.extend<{
  allowedConsoleErrors: { errors: AllowedConsoleError[] };
  failOnConsoleErrors: void;
}>({
  // An object, not a bare array: Playwright reads a two-element array
  // given to `test.use` as a [value, options] fixture tuple.
  allowedConsoleErrors: [{ errors: [] }, { option: true }],
  failOnConsoleErrors: [
    async ({ browser, context, allowedConsoleErrors }, use) => {
      const collected: string[] = [];

      const watchPage = (page: Page): void => {
        page.on("pageerror", (error) => {
          collected.push(`pageerror: ${error.message}`);
        });
        page.on("console", (message) => {
          if (message.type() !== "error") return;
          const text = message.text();
          if (isAllowedConsoleError(text)) return;
          if (allowedConsoleErrors.errors.some(({ pattern }) => pattern.test(text))) {
            return;
          }
          collected.push(`console.error: ${text}`);
        });
      };

      // A browser call to the model server needs the spec to hold the
      // shared stand-in (ticket #1380); see `holdsStandIn`. Limits of this
      // guard: it watches the test's own `context` and the contexts made
      // with `browser.newContext()` inside the test, so it does not see a
      // context created in `beforeAll` (a fixture cannot reach it), nor
      // calls made without a browser page (`page.request`, an
      // APIRequestContext, or a spec's own fetch). It fails a test only
      // when a browser run actually reaches the model call; it is not a
      // scan of the spec's source.
      const unleased = new Set<string>();
      const watchContext = (browserContext: BrowserContext): void => {
        browserContext.on("request", (request) => {
          if (MODEL_CALL_URL.test(request.url()) && !holdsStandIn()) {
            unleased.add(new URL(request.url()).pathname);
          }
        });
        browserContext.on("page", watchPage);
        browserContext.pages().forEach(watchPage);
      };

      watchContext(context);

      const originalNewContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const browserContext = await originalNewContext(options);
        watchContext(browserContext);
        return browserContext;
      };

      try {
        await use(undefined);
      } finally {
        browser.newContext = originalNewContext;
      }

      if (unleased.size > 0) {
        throw new Error(
          `A page called the model server (${[...unleased].join(", ")}) in a spec that does not hold the shared stand-in (ticket #1380): call startStandIn("<file>") in the spec's beforeAll and close it in afterAll (e2e/standIn.ts).`
        );
      }

      if (collected.length > 0) {
        throw new Error(
          `Browser logged errors during the test (ticket #532):\n${collected.join("\n")}`
        );
      }
    },
    { auto: true },
  ],
});

export { expect, type AllowedConsoleError };
