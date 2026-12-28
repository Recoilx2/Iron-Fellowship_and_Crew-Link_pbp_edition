import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
} from "@playwright/test";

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
 * A console error that predates this fixture and is not the app logging
 * a failure under test may be allowlisted below, pattern plus reason;
 * fix none here (ticket #532). Page errors are never allowlisted.
 *
 * A test that provokes an error on purpose (a refusal it asserts, a
 * failure it forces) declares it for itself with `test.use({
 * allowedConsoleErrors: { errors: [...] } })` inside its own `test.describe`
 * (ticket #714): the same pattern plus reason, but it covers only
 * that block, so the guard stays strict for every other spec.
 *
 * A refused or failed request a spec provokes on purpose is declared
 * the same scoped way, by status, with `test.use({
 * allowedConsoleStatuses: { statuses: [{ status: 409, reason: "..." }] }
 * })` (ticket #986): Chromium logs every non-2xx load as a console
 * error, and a status allowed in one spec must not be able to hide
 * the same status failing in another. No status is allowlisted
 * site-wide any more.
 */
interface AllowedConsoleError {
  pattern: RegExp;
  reason: string;
}

interface AllowedConsoleStatus {
  status: number;
  reason: string;
}

const ALLOWED_CONSOLE_ERRORS: AllowedConsoleError[] = [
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

function isAllowedConsoleStatus(
  text: string,
  statuses: AllowedConsoleStatus[]
): boolean {
  return statuses.some(({ status }) =>
    text.startsWith(
      `Failed to load resource: the server responded with a status of ${status} (`
    )
  );
}

export const test = base.extend<{
  allowedConsoleErrors: { errors: AllowedConsoleError[] };
  allowedConsoleStatuses: { statuses: AllowedConsoleStatus[] };
  failOnConsoleErrors: void;
}>({
  // An object, not a bare array: Playwright reads a two-element array
  // given to `test.use` as a [value, options] fixture tuple.
  allowedConsoleErrors: [{ errors: [] }, { option: true }],
  allowedConsoleStatuses: [{ statuses: [] }, { option: true }],
  failOnConsoleErrors: [
    async (
      { browser, context, allowedConsoleErrors, allowedConsoleStatuses },
      use
    ) => {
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
          if (isAllowedConsoleStatus(text, allowedConsoleStatuses.statuses)) {
            return;
          }
          collected.push(`console.error: ${text}`);
        });
      };

      const watchContext = (browserContext: BrowserContext): void => {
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

      if (collected.length > 0) {
        throw new Error(
          `Browser logged errors during the test (ticket #532):\n${collected.join("\n")}`
        );
      }
    },
    { auto: true },
  ],
});

export { expect, type AllowedConsoleError, type AllowedConsoleStatus };
