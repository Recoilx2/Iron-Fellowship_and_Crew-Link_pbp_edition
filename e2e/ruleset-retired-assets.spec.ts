import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { copyRulesetKeepingName } from "./rulesetCopyHelper";
import { layoutCheck } from "./layoutCheck";

/**
 * Retired assets on a ruleset's page (spec #707, ticket #772): removing
 * Hawk while Mara's character holds it names Mara in the confirmation
 * and, once confirmed, retires Hawk through the ruleset change module:
 * it is listed under Retired with Restore, Mara's sheet still shows
 * Hawk, no asset picker offers Hawk, and Restore brings it back. The
 * Assets tab also passes the shared layout check with a retired asset
 * at phone width, and at desktop width without the touch-size part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const HAWK_ID = "asset:classic/companion/hawk";
const HAWK_NAME = "Hawk";

test.describe("a ruleset's creator retires a held asset and restores it", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const rulesetIds: string[] = [];
  const campaignIds: string[] = [];
  const characterIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-retired-assets-gm");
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

  /** Copies Ironsworn as the GM and opens the copy's page. */
  async function openCopy(page: Page): Promise<string> {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Ironsworn", exact: true }),
    ).toBeVisible();
    await copyRulesetKeepingName(page, "Ironsworn");
    const { data: copies, error } = await gm.client
      .from("rulesets")
      .select("id")
      .eq("name", "Copy of Ironsworn")
      .eq("creator", gm.userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !copies || copies.length === 0) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    const id = (copies[0] as { id: string }).id;
    rulesetIds.push(id);
    await page.goto(`/rulesets/${id}`);
    await expect(page.getByRole("button", { name: "Add move" })).toBeVisible();
    return id;
  }

  /** Creates a character through the API, holding Hawk. */
  async function createHolder(
    name: string,
    rulesetId: string,
    campaignId: string,
  ): Promise<string> {
    // Generate the id locally: INSERT ... RETURNING re-checks the row
    // through characters' self-referencing SELECT policy and fails
    // RLS (#69), as in ruleset-assets-by-hand.spec.ts.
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
    characterIds.push(characterId);
    const { error: assetError } = await gm.client
      .from("character_assets")
      .insert({ character_id: characterId, datasworn_id: HAWK_ID });
    if (assetError) {
      throw new Error(
        `e2e: could not give the character its asset: ${assetError.message}`,
      );
    }
    return characterId;
  }

  /** A campaign on the ruleset and Mara's character holding Hawk on it. */
  async function setUpHolder(
    rulesetId: string,
    holderName: string,
  ): Promise<string> {
    const campaignId = await createCampaignAs(
      gm,
      `Hawkwatch sessions ${stamp}`,
      "co-op",
      rulesetId,
    );
    campaignIds.push(campaignId);
    return createHolder(holderName, rulesetId, campaignId);
  }

  /** Opens the Assets tab, where Add asset is the main action. */
  async function openAssetsTab(page: Page) {
    await page.getByRole("tab", { name: /Assets/ }).click();
    await expect(
      page.getByRole("button", { name: "Add asset" }),
    ).toBeVisible();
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

  /** Retires Hawk from the ruleset page, asserting the confirmation. */
  async function retireHawk(page: Page, holderName: string) {
    await page.getByRole("button", { name: `Remove ${HAWK_NAME}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(holderName);
    await expect(dialog).toContainText(`holds ${HAWK_NAME}`);
    await expect(dialog).toContainText(
      `${holderName} keeps ${HAWK_NAME}; no one else can pick it.`,
    );
    await dialog.getByRole("button", { name: "Retire", exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  test("removing a held asset retires it: the holder keeps it, pickers skip it, Restore brings it back", async ({
    page,
  }) => {
    const rulesetId = await openCopy(page);
    const holderName = `Mara ${stamp}`;
    const characterId = await setUpHolder(rulesetId, holderName);

    await openAssetsTab(page);
    await retireHawk(page, holderName);

    expect(await storedRetiredIds(rulesetId)).toContain(HAWK_ID);
    const retiredSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Retired" }) });
    await expect(retiredSection).toBeVisible();
    await expect(retiredSection).toContainText(HAWK_NAME);
    await expect(retiredSection).toContainText("Retired");
    await expect(
      page.getByRole("button", { name: `Restore ${HAWK_NAME}` }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Remove ${HAWK_NAME}` }),
    ).toHaveCount(0);

    // Mara's sheet still shows Hawk, and its picker no longer offers it.
    await signInAs(page, config, gm, `/characters/${characterId}`);
    await expect(
      page.getByRole("heading", { name: holderName }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: HAWK_NAME, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Add Asset", exact: true })
      .click();
    const picker = page.getByRole("dialog");
    await expect(picker).toBeVisible();
    await picker.getByLabel("Search Assets").first().fill(HAWK_NAME);
    await expect(
      page.getByRole("option", { name: HAWK_NAME, exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();

    // Restore through the module brings Hawk back to the pickers.
    await page.goto(`/rulesets/${rulesetId}`);
    await openAssetsTab(page);
    await page
      .getByRole("button", { name: `Restore ${HAWK_NAME}` })
      .click();
    await expect
      .poll(() => storedRetiredIds(rulesetId))
      .not.toContain(HAWK_ID);
    await expect(
      page.getByRole("heading", { name: "Retired" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Remove ${HAWK_NAME}` }),
    ).toBeVisible();
  });

  test("the Assets tab with a retired asset passes the layout check at phone and desktop widths", async ({
    page,
  }) => {
    const rulesetId = await openCopy(page);
    const holderName = `Mara ${stamp}`;
    await setUpHolder(rulesetId, holderName);

    // On a phone the retire confirmation fits with 44px buttons.
    await page.setViewportSize(PHONE);
    await page.goto(`/rulesets/${rulesetId}`);
    await openAssetsTab(page);
    await page.getByRole("button", { name: `Remove ${HAWK_NAME}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(holderName);
    await page.evaluate(() => window.scrollTo(0, 0));
    await layoutCheck(
      page,
      dialog.getByRole("button", { name: "Retire", exact: true }),
    );
    await dialog.getByRole("button", { name: "Retire", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await storedRetiredIds(rulesetId)).toContain(HAWK_ID);

    // At phone width with Hawk retired under Retired, Add asset is the
    // main action and every control is at least 44px.
    await page.goto(`/rulesets/${rulesetId}`);
    await openAssetsTab(page);
    await expect(
      page.getByRole("button", { name: `Restore ${HAWK_NAME}` }),
    ).toBeVisible();
    await layoutCheck(
      page,
      page.getByRole("button", { name: "Add asset" }),
    );

    // At desktop width the same tab passes without the touch-size part.
    await page.setViewportSize(DESKTOP);
    await page.goto(`/rulesets/${rulesetId}`);
    await openAssetsTab(page);
    await expect(
      page.getByRole("button", { name: `Restore ${HAWK_NAME}` }),
    ).toBeVisible();
    await layoutCheck(
      page,
      page.getByRole("button", { name: "Add asset" }),
      { touchSize: false },
    );
  });
});
