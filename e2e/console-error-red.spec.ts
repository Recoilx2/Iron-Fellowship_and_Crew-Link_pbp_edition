import { test, expect } from "./test";

// TEMPORARY red proof for ticket #532: both tests must FAIL under the
// shared fixture because the page logs an error. Deleted before the PR;
// the red output is quoted in the PR body instead.
test("a page logging a console error fails the test", async ({ page }) => {
  await page.goto("about:blank");
  await page.evaluate(() => console.error("red proof: deliberate error"));
  expect(true).toBe(true);
});

test("a page from browser.newContext logging an error fails the test", async ({
  browser,
}) => {
  const browserContext = await browser.newContext();
  const page = await browserContext.newPage();
  await page.goto("about:blank");
  await page.evaluate(() => console.error("red proof: deliberate error"));
  await browserContext.close();
  expect(true).toBe(true);
});
