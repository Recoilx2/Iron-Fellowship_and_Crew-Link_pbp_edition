import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  createCharacterOnRuleset,
  createRulesetCampaign,
  openAssetsTab,
  openRulesetCopy,
  storedAssetAbilityTexts,
  type RulesetAssetsWorld,
} from "./rulesetAssetsHelper";

/**
 * Retired assets read in words, and removed for good once nobody
 * holds them (spec #707, ticket #762): retiring Hawk reads "Retired
 * the asset Hawk" in the history and "Retired assets: Hawk" in
 * Settings, with no braces or quotes; restoring reads "Restored the
 * asset Hawk". Remove on the retired Hawk names Mara while she
 * holds it and deletes nothing; once she drops it, Remove deletes
 * it and it leaves the Retired group.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const HAWK_ID = "asset:classic/companion/hawk";
const HAWK_NAME = "Hawk";
const NO_BRACES_OR_QUOTES = /[{}[\]"'`]/;

test.describe("retired assets read in words and can be removed for good", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let world: RulesetAssetsWorld;
  const rulesetIds: string[] = [];
  const campaignIds: string[] = [];
  const characterIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-retired-words-gm");
    world = { config, gm, rulesetIds, campaignIds, characterIds };
  });

  test.afterAll(async () => {
    for (const id of characterIds) {
      await gm.client
        .from("character_assets")
        .delete()
        .eq("character_id", id);
      await gm.client.from("characters").delete().eq("id", id);
    }
    for (const id of campaignIds) {
      await deleteCampaignAsAdmin(config, id).catch(() => {});
    }
    for (const id of rulesetIds) {
      await adminClient(config).from("rulesets").delete().eq("id", id);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  /** A campaign on the ruleset and Mara's character holding Hawk on it. */
  async function setUpHolder(
    rulesetId: string,
    holderName: string,
  ): Promise<string> {
    const campaignId = await createRulesetCampaign(
      world,
      `Hawkwatch words sessions ${stamp}`,
      rulesetId,
    );
    return createCharacterOnRuleset(
      world,
      holderName,
      rulesetId,
      campaignId,
      HAWK_ID,
    );
  }

  /** The retired asset ids in a ruleset copy's stored settings. */
  async function storedRetiredIds(rulesetId: string): Promise<string[]> {
    const { data, error } = await gm.client
      .from("rulesets")
      .select("settings")
      .eq("id", rulesetId)
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    const settings = (data as { settings: unknown }).settings;
    const retired =
      settings && typeof settings === "object"
        ? (settings as Record<string, unknown>).retiredAssets
        : undefined;
    return Array.isArray(retired)
      ? retired.filter((id): id is string => typeof id === "string")
      : [];
  }

  /** Retires Hawk from the Assets tab, asserting the confirmation. */
  async function retireHawk(page: Page, holderName: string) {
    await page.getByRole("button", { name: `Remove ${HAWK_NAME}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(holderName);
    await expect(dialog).toContainText(`holds ${HAWK_NAME}`);
    await dialog.getByRole("button", { name: "Retire", exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  const historyPanel = (page: Page) =>
    page.getByRole("region", { name: "History" });
  const settingsPanel = (page: Page) =>
    page.getByRole("region", { name: "Settings" });

  test("retiring and restoring Hawk read in words in the history and Settings", async ({
    page,
  }) => {
    const rulesetId = await openRulesetCopy(page, world, "Ironsworn");
    const holderName = `Mara ${stamp}`;
    await setUpHolder(rulesetId, holderName);

    await openAssetsTab(page);
    await retireHawk(page, holderName);
    expect(await storedRetiredIds(rulesetId)).toContain(HAWK_ID);

    await expect(historyPanel(page)).toContainText(
      `Retired the asset ${HAWK_NAME}`,
    );
    await expect(settingsPanel(page)).toContainText(
      `Retired assets: ${HAWK_NAME}`,
    );
    expect(await historyPanel(page).textContent()).not.toMatch(
      NO_BRACES_OR_QUOTES,
    );
    expect(await settingsPanel(page).textContent()).not.toMatch(
      NO_BRACES_OR_QUOTES,
    );

    await page
      .getByRole("button", { name: `Restore ${HAWK_NAME}` })
      .click();
    await expect
      .poll(() => storedRetiredIds(rulesetId))
      .not.toContain(HAWK_ID);
    await expect(historyPanel(page)).toContainText(
      `Restored the asset ${HAWK_NAME}`,
    );
    await expect(settingsPanel(page)).toContainText("Retired assets: None");
  });

  test("Remove on a retired asset names its holder while held, then deletes it once dropped", async ({
    page,
  }) => {
    const rulesetId = await openRulesetCopy(page, world, "Ironsworn");
    const holderName = `Mara ${stamp}`;
    const characterId = await setUpHolder(rulesetId, holderName);

    await openAssetsTab(page);
    await retireHawk(page, holderName);
    expect(await storedRetiredIds(rulesetId)).toContain(HAWK_ID);

    const retiredSection = page.getByRole("region", { name: "Retired" });
    await expect(retiredSection).toBeVisible();
    const retiredRemove = retiredSection.getByRole("button", {
      name: `Remove ${HAWK_NAME}`,
    });
    await expect(retiredRemove).toBeVisible();

    // While Mara holds Hawk, Remove is refused naming her and
    // deletes nothing.
    await retiredRemove.click();
    const refused = page.getByRole("dialog");
    await expect(refused).toBeVisible();
    await expect(refused).toContainText(`Can't remove ${HAWK_NAME}`);
    await expect(refused).toContainText(holderName);
    await expect(refused).toContainText(`holds ${HAWK_NAME}`);
    await expect(
      refused.getByRole("button", { name: "Remove", exact: true }),
    ).toHaveCount(0);
    await refused.getByRole("button", { name: "OK", exact: true }).click();
    await expect(refused).toBeHidden();
    expect(await storedRetiredIds(rulesetId)).toContain(HAWK_ID);
    await expect(retiredSection).toContainText(HAWK_NAME);
    expect(
      await storedAssetAbilityTexts(world, rulesetId, HAWK_NAME),
    ).not.toBeNull();

    // Mara drops Hawk; Remove now confirms and deletes it for good.
    const { error: dropError } = await gm.client
      .from("character_assets")
      .delete()
      .eq("character_id", characterId)
      .eq("datasworn_id", HAWK_ID);
    if (dropError) {
      throw new Error(`e2e: could not drop Hawk: ${dropError.message}`);
    }
    await retiredRemove.click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(`Remove ${HAWK_NAME}?`);
    await confirm
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await expect(confirm).toBeHidden();

    await expect
      .poll(() => storedAssetAbilityTexts(world, rulesetId, HAWK_NAME))
      .toBeNull();
    await expect
      .poll(() => storedRetiredIds(rulesetId))
      .not.toContain(HAWK_ID);
    await expect(
      page.getByRole("heading", { name: "Retired" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Remove ${HAWK_NAME}` }),
    ).toHaveCount(0);
  });
});
