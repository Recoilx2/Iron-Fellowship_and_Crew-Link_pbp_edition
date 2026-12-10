import { test, expect } from "@playwright/test";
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
 * A lone character picks its ruleset (spec #247, ticket #302): creation
 * with no campaign offers the catalogue's rulesets, the character is
 * stored with the pick, and its sheet builds its rules from it —
 * including on a fresh page load, where the start-up ruleset is
 * Ironsworn. An Ironsworn campaign's add-character dialog then offers
 * an Ironsworn lone character but not the Starforged one.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("lone character ruleset", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const campaignIds: string[] = [];
  const createdCharacterIds: string[] = [];
  const stamp = Date.now();
  const starforgedCharacterName = `E2E Lone Starforged ${stamp}`;
  const classicCharacterName = `E2E Lone Ironsworn ${stamp}`;
  const campaignName = `E2E Lone Ruleset Campaign ${stamp}`;
  // Both shipped rulesets label their stats the same, but the edge stat's
  // description differs, so it is the stats assertion that tells the two
  // rulesets apart (#455).
  const classicEdgeDescription =
    "Quickness, agility, and prowess in ranged combat.";
  const starforgedEdgeDescription =
    "Quickness, agility, and prowess when fighting at a distance.";

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-lone-ruleset-gm");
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

  test("a lone Starforged character stores its pick, its sheet follows it, and an Ironsworn campaign does not offer it", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/characters/create");
    // A fresh document load of the create page, then an explicit reload:
    // the start-up ruleset must not leak into the picker's form.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Create your Character" })
    ).toBeVisible();

    // The picker starts on classic and offers the catalogue's rulesets.
    const ruleset = page.getByLabel("Ruleset");
    await expect(ruleset).toContainText("Ironsworn");
    await ruleset.click();
    await page
      .getByRole("option", { name: "Starforged", exact: true })
      .click();

    // The form rebuilds against Starforged: its default-assets guidance
    // names the Starship asset, and the asset picker offers Starforged
    // assets (the Command Vehicle tab exists only in Starforged).
    await expect(
      page.getByRole("alert").filter({ hasText: "Starship asset" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Add Asset" }).click();
    const assetDialog = page.getByRole("dialog");
    await expect(assetDialog).toBeVisible();
    await expect(
      assetDialog.getByRole("tab", { name: "Command Vehicle Assets" })
    ).toBeVisible();
    await expect(
      assetDialog.getByRole("tab", { name: "Ritual Assets" })
    ).toHaveCount(0);
    await assetDialog.getByRole("tab", { name: "Command Vehicle Assets" }).click();
    await assetDialog.getByRole("button", { name: "Select: Starship" }).click();

    await page.getByLabel("Character Name").fill(starforgedCharacterName);
    await page.getByText("Use custom stat values.").click();
    for (const stat of ["edge", "heart", "iron", "shadow", "wits"]) {
      await page.getByLabel(stat, { exact: true }).fill("2");
    }
    await page.getByRole("button", { name: "Create Character" }).click();
    await expect(
      page.getByRole("heading", { name: starforgedCharacterName })
    ).toBeVisible();

    // The saved character carries the pick, outside any campaign.
    const { data: characters, error: characterError } = await gm.client
      .from("characters")
      .select("id,ruleset_id,campaign_id")
      .eq("name", starforgedCharacterName);
    if (characterError) {
      throw new Error(`e2e: could not read created character: ${characterError.message}`);
    }
    expect(characters).toHaveLength(1);
    expect(characters?.[0].ruleset_id).toBe("starforged");
    expect(characters?.[0].campaign_id).toBeNull();
    const starforgedCharacterId = characters?.[0].id ?? "";
    createdCharacterIds.push(starforgedCharacterId);

    // A fresh load of its sheet builds Starforged's rules: the stats are
    // shown and its impacts tab takes Starforged's name, even though the
    // start-up ruleset is Ironsworn.
    await page.goto(`/characters/${starforgedCharacterId}`);
    await expect(
      page.getByRole("heading", { name: starforgedCharacterName })
    ).toBeVisible();
    for (const stat of ["edge", "heart", "iron", "shadow", "wits"]) {
      await expect(page.getByText(stat, { exact: true }).first()).toBeVisible();
    }
    await expect(
      page.getByRole("tab", { name: "Impacts", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Debilities", exact: true })
    ).toHaveCount(0);

    // The rules page spells out which stats those are: edge's description
    // differs between the shipped rulesets, unlike its label.
    await page.getByRole("link", { name: "Rules", exact: true }).first().click();
    await expect(page).toHaveURL(/\/rules$/);
    await expect(page.getByText(starforgedEdgeDescription)).toBeVisible();
    await expect(page.getByText(classicEdgeDescription)).toHaveCount(0);

    // An Ironsworn campaign on the same stack: its add-character dialog
    // offers a lone Ironsworn character created for the occasion, and
    // does not offer the Starforged one.
    const { data, error } = await gm.client.rpc("create_campaign", {
      cname: campaignName,
      ctype: "co-op",
      cruleset: "classic",
    });
    if (error || !data) {
      throw new Error(`e2e: could not create campaign: ${error?.message}`);
    }
    const campaignId = Array.isArray(data) ? data[0] : data;
    campaignIds.push(campaignId);

    // Generate the id locally: INSERT ... RETURNING re-checks the row
    // through characters' self-referencing SELECT policy and fails RLS
    // (#69), as in rulesets-mounted.spec.ts.
    const classicCharacterId = crypto.randomUUID();
    const { error: classicError } = await gm.client.from("characters").insert({
      id: classicCharacterId,
      owner_id: gm.userId,
      name: classicCharacterName,
      ruleset_id: "classic",
    });
    if (classicError) {
      throw new Error(
        `e2e: could not create lone Ironsworn character: ${classicError.message}`
      );
    }
    createdCharacterIds.push(classicCharacterId);

    await page.goto(campaignUrl(campaignId));
    await expect(page.getByRole("heading", { name: campaignName })).toBeVisible();
    await page.getByRole("tab", { name: "Characters" }).click();
    await page.getByRole("button", { name: "Add a Character" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(classicCharacterName)).toBeVisible();
    await expect(dialog.getByText(starforgedCharacterName)).toHaveCount(0);
  });
});
