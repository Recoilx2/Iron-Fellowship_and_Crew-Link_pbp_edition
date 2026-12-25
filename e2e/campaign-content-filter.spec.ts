import { test, expect } from "@playwright/test";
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
 * A campaign's content filter hides matching assets from pickers,
 * never from characters (ticket #374, spec #250): with the filter set
 * through the API (the "no-supernatural" preset), a Starforged
 * campaign's asset picker and its search offer no supernatural asset,
 * while a character already holding one still shows it on their
 * sheet. The Devotant asset is supernatural-tagged in Starforged; the
 * (merely technological) Demolitionist asset stays offered, as the
 * positive control that search still works.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const DEVOTANT_ID = "asset:starforged/path/devotant";

test.describe("campaign content filter", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const campaignIds: string[] = [];
  const createdCharacterIds: string[] = [];
  const stamp = Date.now();
  const campaignName = `E2E Content Filter ${stamp}`;
  const characterName = `E2E Filtered Holder ${stamp}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-content-filter-gm");
  });

  test.afterAll(async () => {
    for (const characterId of createdCharacterIds) {
      await gm.client
        .from("character_assets")
        .delete()
        .eq("character_id", characterId);
      await gm.client.from("characters").delete().eq("id", characterId);
    }
    for (const campaignId of campaignIds) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("the picker and its search lack a filtered asset while a holder still shows it", async ({
    page,
  }) => {
    const campaignId = await createCampaignAs(
      gm,
      campaignName,
      "co-op",
      "starforged",
    );
    campaignIds.push(campaignId);

    // A character in the campaign already holding the supernatural
    // Devotant asset, created through the API like the filter itself.
    // Generate the id locally: INSERT ... RETURNING re-checks the row
    // through characters' self-referencing SELECT policy and fails
    // RLS (#69), as in lone-character-ruleset.spec.ts.
    const characterId = crypto.randomUUID();
    const { error: characterError } = await gm.client
      .from("characters")
      .insert({
        id: characterId,
        owner_id: gm.userId,
        name: characterName,
        campaign_id: campaignId,
        ruleset_id: "starforged",
      });
    if (characterError) {
      throw new Error(
        `e2e: could not create character: ${characterError.message}`,
      );
    }
    createdCharacterIds.push(characterId);

    const { error: assetError } = await gm.client
      .from("character_assets")
      .insert({
        character_id: characterId,
        datasworn_id: DEVOTANT_ID,
      });
    if (assetError) {
      throw new Error(
        `e2e: could not give the character its asset: ${assetError.message}`,
      );
    }

    // The filter, set through the API: no supernatural content.
    const { error: filterError } = await gm.client
      .from("campaigns")
      .update({
        content_filter: { presetId: "no-supernatural", lines: [] },
      })
      .eq("id", campaignId);
    if (filterError) {
      throw new Error(
        `e2e: could not set the campaign filter: ${filterError.message}`,
      );
    }
    const { data: campaigns, error: readError } = await gm.client
      .from("campaigns")
      .select("content_filter")
      .eq("id", campaignId);
    if (readError) {
      throw new Error(
        `e2e: could not read back the filter: ${readError.message}`,
      );
    }
    expect(campaigns).toHaveLength(1);
    expect(campaigns?.[0].content_filter).toMatchObject({
      presetId: "no-supernatural",
    });

    // The holder's sheet still shows the filtered-out asset in full:
    // id lookups are never filtered.
    await signInAs(page, config, gm, `/characters/${characterId}`);
    await expect(
      page.getByRole("heading", { name: characterName }),
    ).toBeVisible();
    await expect(page.getByText("Devotant").first()).toBeVisible();

    // The sheet's asset picker offers no Devotant: not on its Path
    // tab, and not in its search — while search still finds the
    // unfiltered Demolitionist.
    // Exact: the sheet also offers "Add Shared Asset" (Starforged
    // shared assets), which a substring match would hit as well.
    await page
      .getByRole("button", { name: "Add Asset", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: "Path Assets" }).click();
    await expect(
      dialog.getByRole("button", { name: "Select: Devotant" }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Select: Demolitionist" }),
    ).toBeVisible();

    const search = dialog.getByLabel("Search Assets").first();
    await search.fill("Demolitionist");
    await expect(
      page.getByRole("option", { name: "Demolitionist" }),
    ).toBeVisible();
    await search.fill("Devotant");
    await expect(
      page.getByRole("option", { name: "Devotant" }),
    ).toHaveCount(0);
    // The header's "Close Dialog" button, by its unique name: the
    // footer "Close" button and the search popup's toggle are both
    // labelled exactly "Close" while the popup stays open, so even an
    // exact "Close" match would hit two buttons.
    await dialog
      .getByRole("button", { name: "Close Dialog", exact: true })
      .click();
    await expect(dialog).toBeHidden();

    // The create-character picker for this campaign (which learns the
    // campaign from its URL, not from a loaded current campaign) is
    // filtered the same way.
    await page.goto(`/characters/create?campaignId=${campaignId}`);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Create your Character" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Add Asset", exact: true })
      .click();
    const createDialog = page.getByRole("dialog");
    await expect(createDialog).toBeVisible();
    await createDialog.getByRole("tab", { name: "Path Assets" }).click();
    await expect(
      createDialog.getByRole("button", { name: "Select: Devotant" }),
    ).toHaveCount(0);
    await expect(
      createDialog.getByRole("button", { name: "Select: Demolitionist" }),
    ).toBeVisible();

    // The campaign page itself is reachable and carries the filter.
    await page.goto(campaignUrl(campaignId));
    await expect(
      page.getByRole("heading", { name: campaignName }),
    ).toBeVisible();
  });
});
