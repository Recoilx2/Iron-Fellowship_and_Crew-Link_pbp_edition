import { test, expect } from "./test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * On a phone-width viewport, ticket #764 deleted the bottom bar the
 * 64 px footer offset existed to clear, and ticket #957 removed the
 * offset everywhere except the campaign screen: its own Moves and
 * Oracles floating buttons still added 64 px whenever the footer
 * logic reported visible, so at the top of a campaign they floated
 * 64 px above the bottom edge with nothing under them (ticket
 * #1083). The Moves button keeps its normal 16 px offset from the
 * bottom edge and the Oracles button sits above it at its normal
 * 72 px offset, wherever the page is scrolled.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE_VIEWPORT = { width: 390, height: 844 };

test.describe("campaign phone floating buttons", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let campaignId: string;
  const campaignName = `E2E Campaign Phone FABs ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-campaign-phone-fabs-gm");
    // Co-op makes the founder a GM and shows the moves-and-oracles
    // buttons; a solo or guided-player view would hide them.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => undefined);
    }
  });

  test("the Moves button sits 16 px from the bottom and Oracles above it at the top of a campaign on a phone", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE_VIEWPORT);
    await signInAs(page, config, gm, campaignUrl(campaignId));

    await expect(
      page.getByRole("heading", { name: campaignName })
    ).toBeVisible();

    // Scoped to #main-content, where PageContent renders the FABs.
    // The sidebar (also inside #main-content) carries its own Oracles
    // button, but that one has no aria-label — its accessible name
    // comes from its text — while the FAB carries aria-label
    // "Oracles", so locating by label picks the FAB alone.
    const main = page.locator("#main-content");
    const moves = main.getByRole("button", { name: "Moves", exact: true });
    const oracles = main.getByLabel("Oracles", { exact: true });
    await expect(moves).toBeVisible();
    await expect(oracles).toBeVisible();

    // Unscrolled, at the top of the campaign page: the gap under the
    // Moves button is its normal offset alone, with no bar under it
    // to clear, and the Oracles button sits above it.
    await expect
      .poll(async () => {
        const box = await moves.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll here, not a one-shot
        return box ? PHONE_VIEWPORT.height - (box.y + box.height) : -1;
      })
      .toBeCloseTo(16, -1);

    await expect
      .poll(async () => {
        const box = await oracles.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll here, not a one-shot
        return box ? PHONE_VIEWPORT.height - (box.y + box.height) : -1;
      })
      .toBeCloseTo(72, -1);

    await expect
      .poll(async () => {
        const movesBox = await moves.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll here, not a one-shot
        const oraclesBox = await oracles.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll here, not a one-shot
        return movesBox && oraclesBox
          ? oraclesBox.y + oraclesBox.height < movesBox.y
          : false;
      })
      .toBe(true);
  });
});
