import { test, expect } from "@playwright/test";
import { stackConfig } from "./fixtures";

/**
 * The site name comes from the server config at runtime (#294, decision
 * #277): the stack serves `site.json` from the same read-only config
 * volume as the mounted rulesets, and the built page takes its title and
 * app name from it at start-up. Nothing here may skip: setup throws
 * without a running stack copy.
 */

test.describe("site config", () => {
  test("takes the page title from the stack's site config", async ({
    page,
  }) => {
    stackConfig();

    const configResponse = await page.request.get("/config/site.json");
    expect(
      configResponse.ok(),
      "the stack serves a site config at /config/site.json",
    ).toBeTruthy();
    const siteConfig = (await configResponse.json()) as { name?: unknown };
    expect(typeof siteConfig.name).toBe("string");
    const siteName = siteConfig.name as string;
    expect(siteName.trim()).not.toBe("");

    // The shipped name is also the built page's static default, so a
    // title assertion alone would pass even if start-up never fetched
    // the config. Require the page itself to request /config/site.json
    // before believing the title came from the stack's config.
    const configRequest = page.waitForRequest("**/config/site.json");
    await page.goto("/");
    await configRequest;

    await expect(page).toHaveTitle(siteName);
    await expect(
      page.locator('meta[property="og:site_name"]'),
    ).toHaveAttribute("content", siteName);
  });

  test("shows a renamed site without rebuilding the image", async ({
    page,
  }) => {
    stackConfig();

    await page.route("**/config/site.json", async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ name: "Test Table", theme: "sunset" }),
      });
    });

    const configRequest = page.waitForRequest("**/config/site.json");
    await page.goto("/");
    await configRequest;

    await expect(page).toHaveTitle("Test Table");
    await expect(
      page.getByRole("heading", { name: /Welcome.*to Test Table/ }),
    ).toBeVisible();
  });
});
