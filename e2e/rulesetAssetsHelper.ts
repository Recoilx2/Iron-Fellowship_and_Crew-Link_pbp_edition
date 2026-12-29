import type { Page } from "@playwright/test";
import { expect } from "./test";
import {
  createCampaignAs,
  signInAs,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { copyRulesetKeepingName } from "./rulesetCopyHelper";

/**
 * The shared setup for the ruleset assets-by-hand specs (#739, #772):
 * copying a built-in ruleset as its creator, playing a campaign on the
 * copy, creating a character (optionally holding an asset) through the
 * API, and reading a copy's stored asset back. The specs keep their own
 * flows; this one copy keeps the setup in one place.
 */
export interface RulesetAssetsWorld {
  config: StackConfig;
  gm: E2EPerson;
  rulesetIds: string[];
  campaignIds: string[];
  characterIds: string[];
}

/** Copies a built-in ruleset as the GM and opens the copy's page. */
export async function openRulesetCopy(
  page: Page,
  world: RulesetAssetsWorld,
  sourceName: "Ironsworn" | "Starforged",
): Promise<string> {
  const { config, gm } = world;
  await signInAs(page, config, gm, "/rulesets");
  await expect(
    page.getByRole("heading", { name: sourceName, exact: true }),
  ).toBeVisible();
  await copyRulesetKeepingName(page, sourceName);
  const { data: copies, error } = await gm.client
    .from("rulesets")
    .select("id")
    .eq("name", `Copy of ${sourceName}`)
    .eq("creator", gm.userId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error || !copies || copies.length === 0) {
    throw new Error(`e2e: could not read the copy: ${error?.message}`);
  }
  const id = (copies[0] as { id: string }).id;
  world.rulesetIds.push(id);
  await page.goto(`/rulesets/${id}`);
  await expect(page.getByRole("button", { name: "Add move" })).toBeVisible();
  return id;
}

/** Creates a campaign on the ruleset as the GM. */
export async function createRulesetCampaign(
  world: RulesetAssetsWorld,
  name: string,
  rulesetId: string,
): Promise<string> {
  const id = await createCampaignAs(world.gm, name, "co-op", rulesetId);
  world.campaignIds.push(id);
  return id;
}

/** Creates a character on the ruleset through the API, optionally holding an asset. */
export async function createCharacterOnRuleset(
  world: RulesetAssetsWorld,
  name: string,
  rulesetId: string,
  campaignId: string,
  heldAssetId?: string,
): Promise<string> {
  const { gm } = world;
  // Generate the id locally: INSERT ... RETURNING re-checks the row
  // through characters' self-referencing SELECT policy and fails
  // RLS (#69), as in campaign-content-filter.spec.ts.
  const characterId = crypto.randomUUID();
  const { error: characterError } = await gm.client
    .from("characters")
    .insert({
      id: characterId,
      owner_id: gm.userId,
      name,
      campaign_id: campaignId,
      ruleset_id: rulesetId,
    });
  if (characterError) {
    throw new Error(
      `e2e: could not create character: ${characterError.message}`,
    );
  }
  world.characterIds.push(characterId);
  if (heldAssetId) {
    const { error: assetError } = await gm.client
      .from("character_assets")
      .insert({ character_id: characterId, datasworn_id: heldAssetId });
    if (assetError) {
      throw new Error(
        `e2e: could not give the character its asset: ${assetError.message}`,
      );
    }
  }
  return characterId;
}

/** Opens the Assets tab, where Add asset is the main action. */
export async function openAssetsTab(page: Page) {
  await page.getByRole("tab", { name: /Assets/ }).click();
  await expect(
    page.getByRole("button", { name: "Add asset" }),
  ).toBeVisible();
}

/** The stored ability texts of the named asset in a ruleset copy's content. */
export async function storedAssetAbilityTexts(
  world: RulesetAssetsWorld,
  rulesetId: string,
  assetName: string,
): Promise<string | null> {
  const { data, error } = await world.gm.client
    .from("rulesets")
    .select("content")
    .eq("id", rulesetId)
    .single();
  if (error || !data) {
    throw new Error(`e2e: could not read the copy: ${error?.message}`);
  }
  type Rec = Record<string, unknown>;
  const find = (value: unknown): string | null => {
    if (Array.isArray(value)) {
      for (const entry of value) {
        const hit = find(entry);
        if (hit !== null) return hit;
      }
      return null;
    }
    if (!value || typeof value !== "object") return null;
    const record = value as Rec;
    if (
      record.type === "asset" &&
      record.name === assetName &&
      Array.isArray(record.abilities)
    ) {
      return record.abilities
        .map((ability) =>
          ability && typeof ability === "object" && "text" in ability
            ? String((ability as Rec).text)
            : "",
        )
        .join(" | ");
    }
    for (const entry of Object.values(record)) {
      const hit = find(entry);
      if (hit !== null) return hit;
    }
    return null;
  };
  return find(data.content);
}
