import { expect, type Page } from "@playwright/test";

// The token-map steps shared by the tokens spec and the journey-prompt
// spec (ticket #603): finding a token on an open location map, waiting
// for it to stand on a hex, opening a location's map, and placing or
// moving a token with the Place Token tool. Each spec names its own
// location, so the caller passes the name to `openLocationMap`.
export function tokenOnMap(page: Page, tokenName: string) {
  return page.locator("g.token").filter({ hasText: tokenName });
}

// The token stands on the hex it was placed on: its box sits inside
// that hexagon's box. Polls like expectTokenInHexSoon below: after a
// move the token is already visible on its old hex, and a one-shot
// boundingBox() can land mid re-render of the moved token, where
// Playwright reports no box for the SVG g (CI run 50657705438,
// tokens.spec.ts:294). Polling until the centre sits in the target
// hex keeps the same assertion without racing the re-render.
export async function expectTokenInHex(
  page: Page,
  tokenName: string,
  hexIndex: number
) {
  await expect(tokenOnMap(page, tokenName)).toBeVisible();
  await expectTokenInHexSoon(page, tokenName, hexIndex);
}

// The token reaches this page's open map live: by default the wait
// bounds at 6 s, well under the listener's 10 s reconcile tick, so a
// pass cannot rest on that backstop alone (the #337 live tests). A
// caller may pass a longer bound only for a sacrificial sighting
// that makes no live claim (see the second-location leg in the
// tokens spec).
export async function expectTokenInHexSoon(
  page: Page,
  tokenName: string,
  hexIndex: number,
  timeoutMs = 6_000
) {
  await expect
    .poll(
      async () => {
        const hexBox = await page
          .locator("polygon.hexagon")
          .nth(hexIndex)
          .boundingBox();
        const tokenBox = await tokenOnMap(page, tokenName).boundingBox();
        if (!hexBox || !tokenBox) return false;
        const centerX = tokenBox.x + tokenBox.width / 2;
        const centerY = tokenBox.y + tokenBox.height / 2;
        return (
          centerX >= hexBox.x &&
          centerX <= hexBox.x + hexBox.width &&
          centerY >= hexBox.y &&
          centerY <= hexBox.y + hexBox.height
        );
      },
      { timeout: timeoutMs }
    )
    .toBe(true);
}

export async function openLocationMap(page: Page, locationName: string) {
  const sections = page.getByRole("tablist", {
    name: "Campaign sections",
  });
  await sections.getByRole("tab", { name: "Locations" }).click();
  await expect(page.getByText(locationName).first()).toBeVisible();
  await page.getByText(locationName).first().click();
  await expect(page.locator("polygon.hexagon").first()).toBeVisible();
}

export async function clickHexWithTokenTool(
  page: Page,
  tokenName: string,
  hexIndex: number
) {
  await page.getByRole("button", { name: "Place Token" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: tokenName }).click();
  await page.locator("polygon.hexagon").nth(hexIndex).click();
}
