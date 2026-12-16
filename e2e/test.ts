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
 */
interface AllowedConsoleError {
  pattern: RegExp;
  reason: string;
}

const ALLOWED_CONSOLE_ERRORS: AllowedConsoleError[] = [];

function isAllowedConsoleError(text: string): boolean {
  return ALLOWED_CONSOLE_ERRORS.some(({ pattern }) => pattern.test(text));
}

export const test = base.extend<{ failOnConsoleErrors: void }>({
  failOnConsoleErrors: [
    async ({ browser, context }, use) => {
      const collected: string[] = [];

      const watchPage = (page: Page): void => {
        page.on("pageerror", (error) => {
          collected.push(`pageerror: ${error.message}`);
        });
        page.on("console", (message) => {
          if (message.type() !== "error") return;
          const text = message.text();
          if (isAllowedConsoleError(text)) return;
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

export { expect };
