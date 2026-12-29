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
 * Assets by hand on a ruleset's page (spec #707, ticket #739): a
 * ruleset's creator adds a companion asset with three abilities in the
 * shared asset form, edits an ability, sees both in the page history
 * and undoes the edit; a character on the ruleset finds the added
 * asset in its asset picker; removing an unheld asset confirms and
 * deletes it, while removing Hawk while Mara holds it is refused in
 * her name and the asset stays; and on a phone the form opens full
 * screen with the usage notice at its top.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const ASSET_NAME = "Gull";
const ABILITY_TEXTS = [
  "When you undertake a journey with your gull aloft, add +1.",
  "When you face danger using your gull to harass your foes, add +1.",
  "When your gull aids you, take +1 momentum on a hit.",
];
const EDITED_TEXT = "When you undertake a journey with your gull aloft, add +2.";
const HAWK_ID = "asset:classic/companion/hawk";

test.describe("a ruleset's creator adds, edits and removes assets by hand", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const rulesetIds: string[] = [];
  const campaignIds: string[] = [];
  const characterIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-assets-by-hand-gm");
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

  /** Copies a built-in ruleset as the GM and opens the copy's page. */
  async function openCopy(
    page: Page,
    sourceName: "Ironsworn" | "Starforged",
  ): Promise<string> {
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
    rulesetIds.push(id);
    await page.goto(`/rulesets/${id}`);
    await expect(page.getByRole("button", { name: "Add move" })).toBeVisible();
    return id;
  }

  async function playBy(
    name: string,
    rulesetId: string,
  ): Promise<string> {
    const id = await createCampaignAs(gm, name, "co-op", rulesetId);
    campaignIds.push(id);
    return id;
  }

  /** Creates a character on the ruleset through the API, optionally holding an asset. */
  async function createCharacter(
    name: string,
    rulesetId: string,
    campaignId: string,
    heldAssetId?: string,
  ): Promise<string> {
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
    characterIds.push(characterId);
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
  async function openAssetsTab(page: Page) {
    await page.getByRole("tab", { name: /Assets/ }).click();
    await expect(
      page.getByRole("button", { name: "Add asset" }),
    ).toBeVisible();
  }

  /** The stored ability texts of the named asset in a ruleset copy's content. */
  async function storedAssetAbilityTexts(
    rulesetId: string,
    assetName: string,
  ): Promise<string | null> {
    const { data, error } = await gm.client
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

  /** Adds Gull (three abilities) through the form, in a companion collection. */
  async function addGull(page: Page) {
    await openAssetsTab(page);
    await page.getByRole("button", { name: "Add asset" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(ASSET_NAME);

    // The collection picker offers the ruleset's own collections.
    const picker = dialog.getByLabel("Asset collection");
    await expect(picker).toBeVisible();
    await picker.click();
    await page.getByRole("option", { name: /companion/i }).first().click();

    for (let i = 0; i < ABILITY_TEXTS.length; i++) {
      await dialog.getByRole("button", { name: "Add Ability" }).click();
    }
    for (let i = 0; i < ABILITY_TEXTS.length; i++) {
      await dialog
        .getByRole("button", { name: `Ability ${i + 1}`, exact: true })
        .click();
      await dialog.getByLabel(`Ability ${i + 1} Label`).fill(`Ability ${i + 1}`);
      const editor = dialog.getByRole("textbox", {
        name: `Ability ${i + 1} Text`,
      });
      await editor.click();
      await editor.pressSequentially(ABILITY_TEXTS[i]);
    }

    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("button", { name: `Edit ${ASSET_NAME}` }),
    ).toBeVisible();
  }

  /** Rewrites the first ability's text through its Edit button. */
  async function editFirstAbilityText(page: Page) {
    await page
      .getByRole("button", { name: `Edit ${ASSET_NAME}` })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Ability 1", exact: true })
      .click();
    const editor = dialog.getByRole("textbox", { name: "Ability 1 Text" });
    await expect(editor).toContainText("add +1");
    await editor.click();
    await editor.press("Control+a");
    await editor.pressSequentially(EDITED_TEXT);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  for (const sourceName of ["Ironsworn", "Starforged"] as const) {
    test(`on a copy of ${sourceName}, the creator adds an asset, edits an ability, finds both in the history and undoes the edit`, async ({
      page,
    }) => {
      const rulesetId = await openCopy(page, sourceName);

      await addGull(page);
      expect(await storedAssetAbilityTexts(rulesetId, ASSET_NAME)).toContain(
        ABILITY_TEXTS[0],
      );

      await editFirstAbilityText(page);
      expect(await storedAssetAbilityTexts(rulesetId, ASSET_NAME)).toContain(
        "add +2",
      );

      await expect(
        page.getByText(`Added the asset ${ASSET_NAME}`),
      ).toBeVisible();
      const editedEntry = page.locator("li", {
        hasText: `Edited the asset ${ASSET_NAME}`,
      });
      await expect(editedEntry).toBeVisible();
      await editedEntry.getByRole("button", { name: "Undo" }).click();

      await expect
        .poll(() => storedAssetAbilityTexts(rulesetId, ASSET_NAME))
        .toContain(ABILITY_TEXTS[0]);
      await expect
        .poll(() => storedAssetAbilityTexts(rulesetId, ASSET_NAME))
        .not.toContain("add +2");
    });
  }

  test("a character on the ruleset finds the added asset in its asset picker", async ({
    page,
  }) => {
    const rulesetId = await openCopy(page, "Ironsworn");
    const campaignId = await playBy(
      `Gull-watch sessions ${stamp}`,
      rulesetId,
    );
    const characterName = `Gullnie ${stamp}`;
    const characterId = await createCharacter(
      characterName,
      rulesetId,
      campaignId,
    );
    await addGull(page);

    await signInAs(page, config, gm, `/characters/${characterId}`);
    await expect(
      page.getByRole("heading", { name: characterName }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Add Asset", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Search Assets").first().fill(ASSET_NAME);
    await expect(
      page.getByRole("option", { name: ASSET_NAME, exact: true }),
    ).toBeVisible();
  });

  test("removing an unheld asset confirms and deletes it", async ({ page }) => {
    const rulesetId = await openCopy(page, "Ironsworn");
    const campaignName = `Gullhaven sessions ${stamp}`;
    await playBy(campaignName, rulesetId);
    await addGull(page);

    // Nobody holds Gull; the confirmation names the campaign playing
    // by the ruleset before it deletes.
    await page
      .getByRole("button", { name: `Remove ${ASSET_NAME}` })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(campaignName);
    await expect(dialog).toContainText("leaves their games");

    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(
      page.getByRole("button", { name: `Edit ${ASSET_NAME}` }),
    ).toHaveCount(0);
    expect(await storedAssetAbilityTexts(rulesetId, ASSET_NAME)).toBeNull();
  });

  test("removing an asset Mara holds is refused in her name and the asset stays", async ({
    page,
  }) => {
    const rulesetId = await openCopy(page, "Ironsworn");
    const campaignId = await playBy(
      `Hawkwatch sessions ${stamp}`,
      rulesetId,
    );
    const holderName = `Mara ${stamp}`;
    await createCharacter(holderName, rulesetId, campaignId, HAWK_ID);

    await openAssetsTab(page);
    await page.getByRole("button", { name: "Remove Hawk" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(holderName);
    await expect(dialog).toContainText("holds Hawk");
    // Refused: there is no confirm, only OK, and nothing is removed.
    await expect(
      dialog.getByRole("button", { name: "Remove", exact: true }),
    ).toHaveCount(0);
    await dialog.getByRole("button", { name: "OK", exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(
      page.getByRole("button", { name: "Edit Hawk" }),
    ).toBeVisible();
    expect(await storedAssetAbilityTexts(rulesetId, "Hawk")).not.toBeNull();
  });

  test("on a phone the form opens full screen with the usage notice at its top and the layout check passes", async ({
    page,
  }) => {
    // Copy at desktop width: on a phone the catalogue row's Copy hides
    // behind the row's menu. Then shrink and reload so the page reads
    // the usage it now has.
    const rulesetId = await openCopy(page, "Ironsworn");
    await playBy(`Phone-gull sessions ${stamp}`, rulesetId);
    await page.setViewportSize(PHONE);
    await page.goto(`/rulesets/${rulesetId}`);
    await openAssetsTab(page);
    const addAsset = page.getByRole("button", { name: "Add asset" });
    await layoutCheck(page, addAsset);

    await addAsset.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Full screen at phone width, with the usage notice first in the form.
    const paper = page.locator(".MuiDialog-paperFullScreen");
    await expect
      .poll(() =>
        paper.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return [rect.width, rect.height];
        }),
      )
      .toEqual([PHONE.width, PHONE.height]);
    const notice = dialog.getByText(/campaign uses this ruleset; changes apply/);
    await expect(notice).toBeVisible();
    const noticeFirst = await notice.evaluate((element) => {
      const nameField = document.querySelector('input[name="label"]');
      return Boolean(
        nameField &&
          element.compareDocumentPosition(nameField) & 4 &&
          element.getBoundingClientRect().top <=
            nameField.getBoundingClientRect().top,
      );
    });
    expect(noticeFirst).toBe(true);

    // An ability's fields fit the phone width: no sideways scroll.
    // A new ability starts collapsed, as in addGull: expand it first.
    await dialog.getByRole("button", { name: "Add Ability" }).click();
    await dialog
      .getByRole("button", { name: "Ability 1", exact: true })
      .click();
    await expect(dialog.getByLabel("Ability 1 Label")).toBeVisible();

    // Move focus to the name field: the description editor's skip link
    // overlays only while it holds focus (by design, like skip-to-content).
    await dialog.getByRole("textbox", { name: "Name", exact: true }).click();

    await layoutCheck(
      page,
      dialog.getByRole("button", { name: "Save", exact: true }),
    );
  });
});
