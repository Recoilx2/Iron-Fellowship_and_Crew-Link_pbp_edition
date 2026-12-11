import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  campaignUrl,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * A campaign's expansion settings offer only its own ruleset's
 * expansions (ticket #303): a Starforged campaign lists Starforged's
 * expansions and none of Ironsworn's, and an Ironsworn campaign the
 * other way round.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("expansion selector ruleset", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const campaignIds: string[] = [];
  const stamp = Date.now();
  const starforgedName = `E2E Expansions Starforged ${stamp}`;
  const classicName = `E2E Expansions Ironsworn ${stamp}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-expansion-selector-gm");
  });

  test.afterAll(async () => {
    for (const campaignId of campaignIds) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  async function createCampaign(
    name: string,
    rulesetId: string,
  ): Promise<string> {
    // Co-op makes the founder a GM, so the campaign settings menu shows
    // the expansions entry.
    const { data, error } = await gm.client.rpc("create_campaign", {
      cname: name,
      ctype: "co-op",
      cruleset: rulesetId,
    });
    if (error || !data) {
      throw new Error(`e2e: could not create campaign: ${error?.message}`);
    }
    const campaignId = Array.isArray(data) ? data[0] : data;
    campaignIds.push(campaignId);
    return campaignId;
  }

  async function openExpansionSettings(
    page: Page,
    campaignId: string,
    campaignName: string,
  ) {
    await page.goto(campaignUrl(campaignId));
    await expect(
      page.getByRole("heading", { name: campaignName }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Campaign Settings" }).click();
    await page
      .getByRole("menuitem", { name: "Expansions & Homebrew" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    return dialog;
  }

  test("a Starforged campaign's expansion settings offer only Starforged's expansions", async ({
    page,
  }) => {
    const starforgedId = await createCampaign(starforgedName, "starforged");
    await signInAs(page, config, gm, campaignUrl(starforgedId));

    const dialog = await openExpansionSettings(
      page,
      starforgedId,
      starforgedName,
    );

    await expect(
      dialog.getByRole("checkbox", { name: /Sundered Isles/ }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("checkbox", { name: /Starsmith Expanded Oracles/ }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("checkbox", { name: /Ironsworn: Delve/ }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("checkbox", { name: /Ironsworn Lodestar/ }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("checkbox", { name: /Ironsmith/ }),
    ).toHaveCount(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    const classicId = await createCampaign(classicName, "classic");
    const classicDialog = await openExpansionSettings(
      page,
      classicId,
      classicName,
    );

    await expect(
      classicDialog.getByRole("checkbox", { name: /Ironsworn: Delve/ }),
    ).toBeVisible();
    await expect(
      classicDialog.getByRole("checkbox", { name: /Ironsmith/ }),
    ).toBeVisible();
    await expect(
      classicDialog.getByRole("checkbox", { name: /Sundered Isles/ }),
    ).toHaveCount(0);
    await expect(
      classicDialog.getByRole("checkbox", {
        name: /Starsmith Expanded Oracles/,
      }),
    ).toHaveCount(0);
  });
});
