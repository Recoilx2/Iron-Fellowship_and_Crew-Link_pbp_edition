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
 * Two campaigns on one stack play different games (spec #247, ticket #284):
 * the create-campaign dialog's ruleset picker defaults to Ironsworn
 * (classic) and can pick Starforged, and each campaign page builds its
 * rules from its own ruleset — its sidebar moves and its characters' stats
 * follow the campaign, including opening one campaign after the other with
 * no reload.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("campaign rulesets", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const campaignIds: string[] = [];
  const stamp = Date.now();
  const starforgedName = `E2E Starforged ${stamp}`;
  const classicName = `E2E Ironsworn ${stamp}`;
  // Both shipped rulesets label their stats the same, but the edge stat's
  // description differs, so it is the stats assertion that tells the two
  // rulesets apart (#455).
  const classicEdgeDescription =
    "Quickness, agility, and prowess in ranged combat.";
  const starforgedEdgeDescription =
    "Quickness, agility, and prowess when fighting at a distance.";
  const createdCharacterIds: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-gm");
  });

  test.afterAll(async () => {
    for (const characterId of createdCharacterIds) {
      // Best-effort cleanup: supabase-js resolves with an error instead of
      // throwing, so a failed delete does not stop the cleanup below.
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

  async function createCampaignViaDialog(
    page: Page,
    name: string,
    pickStarforged: boolean
  ): Promise<string> {
    await page.getByRole("button", { name: "Create a Campaign" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Campaign Name", { exact: true }).fill(name);
    // Co-op makes the founder a GM, so the moves sidebar is shown.
    await dialog.getByRole("button", { name: "Co-op" }).click();

    const ruleset = dialog.getByLabel("Ruleset");
    if (pickStarforged) {
      await ruleset.click();
      await page
        .getByRole("option", { name: "Starforged", exact: true })
        .click();
    } else {
      // The picker starts on classic (#305).
      await expect(ruleset).toContainText("Ironsworn");
    }

    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
    await expect(page.getByRole("heading", { name })).toBeVisible();
    // The campaign page adds ?tab=chat to the URL; the id is its last segment.
    return new URL(page.url()).pathname.split("/").pop() ?? "";
  }

  async function addCampaignCharacter(
    campaignId: string,
    name: string,
    rulesetId: string
  ): Promise<void> {
    // A character in a campaign carries that campaign's ruleset (#285):
    // the database refuses a mismatch, so the insert names the pick.
    const { error } = await gm.client.from("characters").insert({
      owner_id: gm.userId,
      name,
      campaign_id: campaignId,
      ruleset_id: rulesetId,
    });
    if (error) {
      throw new Error(`e2e: could not create campaign character: ${error.message}`);
    }
  }

  async function expectCampaignRulesOnPage(
    page: Page,
    campaignName: string,
    characterName: string,
    ownMove: string,
    otherMove: string,
    ownStatDescription: string,
    otherStatDescription: string,
    trackLabel: string,
    rulesetId: string
  ): Promise<void> {
    await expect(page.getByRole("heading", { name: campaignName })).toBeVisible();

    // The sidebar moves are the campaign ruleset's moves.
    const filter = page.getByRole("textbox", { name: "Filter Moves" });
    await filter.fill(ownMove);
    await expect(
      page.getByRole("button", { name: ownMove, exact: true })
    ).toBeVisible();
    await filter.fill(otherMove);
    await expect(
      page.getByRole("button", { name: otherMove, exact: true })
    ).toHaveCount(0);
    await filter.fill("");

    // Its character card carries that ruleset's stats, and the track
    // accordion its ruleset calls by its own name.
    await page.getByRole("tab", { name: "Characters" }).click();
    const card = page.locator(
      `xpath=//h3[normalize-space()='${characterName}']/ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' MuiCard-root ')][1]`
    );
    await expect(card).toBeVisible();
    for (const stat of ["edge", "heart", "iron", "shadow", "wits"]) {
      await expect(card.getByText(stat, { exact: true })).toBeVisible();
    }
    await expect(card.getByText("Momentum", { exact: true })).toBeVisible();
    await expect(card.getByText(trackLabel, { exact: true })).toBeVisible();

    // The rules page spells out which stats those are: edge's description
    // differs between the shipped rulesets, unlike its label. The page
    // shows its picked ruleset (classic by default, #293), so pick this
    // campaign's first.
    await page.getByRole("link", { name: "Rules", exact: true }).first().click();
    await expect(page).toHaveURL(/\/rules$/);
    const picker = page.getByLabel("Ruleset", { exact: true });
    await picker.selectOption(rulesetId);
    await expect(picker).toHaveValue(rulesetId);
    await expect(page.getByText(ownStatDescription)).toBeVisible();
    await expect(page.getByText(otherStatDescription)).toHaveCount(0);
  }

  async function expectCampaignRules(
    page: Page,
    campaignId: string,
    campaignName: string,
    characterName: string,
    ownMove: string,
    otherMove: string,
    ownStatDescription: string,
    otherStatDescription: string,
    trackLabel: string,
    rulesetId: string
  ): Promise<void> {
    await page.goto(campaignUrl(campaignId));
    await expectCampaignRulesOnPage(
      page,
      campaignName,
      characterName,
      ownMove,
      otherMove,
      ownStatDescription,
      otherStatDescription,
      trackLabel,
      rulesetId
    );
  }

  /** Switches campaigns in-app (no page load) and proves it with a marker. */
  async function switchCampaignInApp(
    page: Page,
    campaignName: string
  ): Promise<void> {
    await page.locator('a[href="/campaigns"]').first().click();
    await expect(page).toHaveURL(/\/campaigns$/);
    await page.getByText(campaignName, { exact: true }).first().click();
    await expect(
      page.getByRole("heading", { name: campaignName, exact: true })
    ).toBeVisible();
    const marker = await page.evaluate(() => {
      return (window as unknown as { e2eRulesetMarker?: string })
        .e2eRulesetMarker;
    });
    expect(marker).toBe("still-here");
  }

  test("an Ironsworn and a Starforged campaign each play by their own rules", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/campaigns");

    const starforgedId = await createCampaignViaDialog(
      page,
      starforgedName,
      true
    );
    campaignIds.push(starforgedId);
    await addCampaignCharacter(starforgedId, "E2E Nova", "starforged");
    await expectCampaignRules(
      page,
      starforgedId,
      starforgedName,
      "E2E Nova",
      "Set a Course",
      "Undertake a Journey",
      starforgedEdgeDescription,
      classicEdgeDescription,
      "Legacy Tracks",
      "starforged"
    );

    await page.goto("/campaigns");
    const classicId = await createCampaignViaDialog(page, classicName, false);
    campaignIds.push(classicId);
    await addCampaignCharacter(classicId, "E2E Rowan", "classic");
    await expectCampaignRules(
      page,
      classicId,
      classicName,
      "E2E Rowan",
      "Undertake a Journey",
      "Set a Course",
      classicEdgeDescription,
      starforgedEdgeDescription,
      "XP and Bonds",
      "classic"
    );

    // Opening one campaign after the other in-app, with no page load, shows
    // each one's rules: a window marker survives both switches (#455).
    await page.evaluate(() => {
      (window as unknown as { e2eRulesetMarker?: string }).e2eRulesetMarker =
        "still-here";
    });
    await switchCampaignInApp(page, starforgedName);
    await expectCampaignRulesOnPage(
      page,
      starforgedName,
      "E2E Nova",
      "Set a Course",
      "Undertake a Journey",
      starforgedEdgeDescription,
      classicEdgeDescription,
      "Legacy Tracks",
      "starforged"
    );

    await switchCampaignInApp(page, classicName);
    await expectCampaignRulesOnPage(
      page,
      classicName,
      "E2E Rowan",
      "Undertake a Journey",
      "Set a Course",
      classicEdgeDescription,
      starforgedEdgeDescription,
      "XP and Bonds",
      "classic"
    );
  });

  test("reloading a Starforged campaign's character create page builds a Starforged character", async ({
    page,
  }) => {
    const { data, error } = await gm.client.rpc("create_campaign", {
      cname: `E2E Created Campaign ${stamp}`,
      ctype: "co-op",
      cruleset: "starforged",
    });
    if (error || !data) {
      throw new Error(`e2e: could not create campaign: ${error?.message}`);
    }
    const campaignId = Array.isArray(data) ? data[0] : data;
    campaignIds.push(campaignId);

    await signInAs(page, config, gm, "/campaigns");
    // A fresh document load of the create page, then an explicit reload:
    // a previously loaded ruleset must not leak into the campaign's
    // create page.
    await page.goto(`/characters/create?campaignId=${campaignId}`);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Create your Character" })
    ).toBeVisible();

    // The asset picker offers Starforged assets, not a previously
    // loaded ruleset's: the Command Vehicle tab exists only in
    // Starforged, and the classic Ritual tab is gone.
    await page.getByRole("button", { name: "Add Asset" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("tab", { name: "Command Vehicle Assets" })
    ).toBeVisible();
    await expect(
      dialog.getByRole("tab", { name: "Ritual Assets" })
    ).toHaveCount(0);
    await dialog.getByRole("tab", { name: "Command Vehicle Assets" }).click();
    await dialog.getByRole("button", { name: "Select: Starship" }).click();
    await expect(page.getByText("Starship").first()).toBeVisible();

    const characterName = `E2E Created ${stamp}`;
    await page.getByLabel("Character Name").fill(characterName);
    await page.getByText("Use custom stat values.").click();
    for (const stat of ["edge", "heart", "iron", "shadow", "wits"]) {
      await page.getByLabel(stat, { exact: true }).fill("2");
    }
    await page.getByRole("button", { name: "Create Character" }).click();
    await expect(page).toHaveURL(new RegExp(`/campaigns/${campaignId}`));

    // The saved character is Starforged, in the campaign, carrying the
    // Starforged asset picked above.
    const { data: characters, error: characterError } = await gm.client
      .from("characters")
      .select("id,ruleset_id,campaign_id")
      .eq("name", characterName);
    if (characterError) {
      throw new Error(`e2e: could not read created character: ${characterError.message}`);
    }
    expect(characters).toHaveLength(1);
    expect(characters?.[0].ruleset_id).toBe("starforged");
    expect(characters?.[0].campaign_id).toBe(campaignId);
    const createdCharacterId = characters?.[0].id ?? "";
    createdCharacterIds.push(createdCharacterId);

    const { data: assets, error: assetsError } = await gm.client
      .from("character_assets")
      .select("datasworn_id")
      .eq("character_id", createdCharacterId);
    if (assetsError) {
      throw new Error(`e2e: could not read created assets: ${assetsError.message}`);
    }
    expect(assets).toHaveLength(1);
    expect(String(assets?.[0].datasworn_id)).toContain("starship");
  });
});
