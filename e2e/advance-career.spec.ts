import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  joinCampaignAs,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";

/**
 * Advancing a character along a ruleset's path (spec #1389, task 5): on a
 * ruleset with two assets and one advancement entry (Scout, then Ranger for
 * 3 XP), a player fills the experience, upgrades Scout, and Advance then
 * shows. Advancing spends the experience, adds Ranger with its starting
 * abilities, marks Scout completed (kept) and posts the note to the
 * campaign's chat. The campaign's GM undoes it from the character's card:
 * the experience returns, Ranger goes, Scout is open again, and a note says
 * so. A second run at 390x844 on a character outside any campaign (whose
 * owner undoes its own latest advance) passes the shared layout check with
 * each new dialog open and sizes the new buttons.
 *
 * The ruleset is the invented Trail Craft package the ruleset-file checks
 * use, cut to two assets; no published game content. Nothing here may
 * skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const SCOUT = "asset:trail_craft/path/scout";
const RANGER = "asset:trail_craft/path/ranger";
const COST = 3;

interface TrailCraftFile {
  settings: Record<string, unknown>;
  datasworn: {
    assets: {
      path: { contents: Record<string, unknown> };
    };
  };
}

/** The invented ruleset: the Trail Craft fixture cut to Scout and Ranger. */
function fixtureRuleset(name: string) {
  const file = JSON.parse(
    readFileSync(
      resolve(
        __dirname,
        "..",
        "src/data/__tests__/fixtures/rulesetCheck/clean.ruleset.json",
      ),
      "utf8",
    ),
  ) as TrailCraftFile;
  const contents = file.datasworn.assets.path.contents;
  file.datasworn.assets.path.contents = {
    scout: contents.scout,
    ranger: contents.ranger,
  };
  return {
    name,
    content: file.datasworn,
    settings: {
      ...file.settings,
      advancement: [{ asset: RANGER, from: [SCOUT], xp: COST }],
    },
  };
}

test.describe("advancing a character along a ruleset's path", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let player: E2EPerson;
  let rulesetId: string;
  const campaignIds: string[] = [];
  const characterIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    try {
      config = stackConfig();
      gm = await createPerson(config, "e2e-advance-gm");
      player = await createPerson(config, "e2e-advance-player");
      const ruleset = fixtureRuleset(`E2E Trail Craft ${stamp}`);
      const { data, error } = await gm.client
        .from("rulesets")
        .insert({ ...ruleset, creator: gm.userId, source: "user" })
        .select("id")
        .single();
      if (error || !data) {
        throw new Error(`e2e: could not create the ruleset: ${error?.message}`);
      }
      rulesetId = (data as { id: string }).id;
    } catch (error) {
      console.log(`ADVANCE-DEBUG beforeAll: ${String(error)} ${(error as Error)?.stack ?? ""}`);
      throw error;
    }
  });

  test.afterAll(async () => {
    const admin = adminClient(config);
    for (const id of characterIds) {
      await admin.from("characters").delete().eq("id", id);
    }
    for (const id of campaignIds) {
      await deleteCampaignAsAdmin(config, id).catch(() => {});
    }
    if (rulesetId) {
      await admin.from("rulesets").delete().eq("id", rulesetId);
    }
    await Promise.all(
      [gm, player].map((person) =>
        person
          ? deletePerson(config, person.userId).catch(() => {})
          : Promise.resolve(),
      ),
    );
  });

  /** The player's character on the ruleset, holding Scout with only its first ability marked. */
  async function createCharacter(
    name: string,
    campaignId: string | null,
    earned: number,
    abilities: Record<number, boolean> = { 0: true, 1: false, 2: false },
  ): Promise<string> {
    // The id is made here: INSERT ... RETURNING re-checks the row through the
    // characters SELECT policy and fails RLS (#69).
    const id = crypto.randomUUID();
    const { error } = await player.client.from("characters").insert({
      id,
      owner_id: player.userId,
      name,
      campaign_id: campaignId,
      ruleset_id: rulesetId,
      experience: { earned, spent: 0 },
    });
    if (error) {
      throw new Error(`e2e: could not create the character: ${error.message}`);
    }
    characterIds.push(id);
    const { error: assetError } = await player.client
      .from("character_assets")
      .insert({
        character_id: id,
        datasworn_id: SCOUT,
        enabled_abilities: abilities,
        sort_order: 0,
      });
    if (assetError) {
      throw new Error(`e2e: could not give Scout: ${assetError.message}`);
    }
    return id;
  }

  async function storedState(characterId: string) {
    const { data: character } = await player.client
      .from("characters")
      .select("experience")
      .eq("id", characterId)
      .single();
    const { data: assets } = await player.client
      .from("character_assets")
      .select("datasworn_id,completed,enabled_abilities")
      .eq("character_id", characterId)
      .order("sort_order");
    return {
      experience: (character as { experience: unknown }).experience,
      assets: assets as {
        datasworn_id: string;
        completed: boolean;
        enabled_abilities: Record<string, boolean>;
      }[],
    };
  }

  async function openSheet(page: Page, characterId: string, name: string) {
    await signInAs(page, config, player, `/characters/${characterId}`);
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await page.getByRole("tab", { name: "Assets" }).click();
    await expect(
      page.getByRole("heading", { name: "Scout", exact: true }),
    ).toBeVisible();
  }

  test("a player earns the experience, upgrades Scout and advances to Ranger; the GM undoes it", async ({
    browser,
  }) => {
   try {
    const name = `Liesel ${stamp}`;
    const campaignId = await createCampaignAs(
      gm,
      `E2E Advance ${stamp}`,
      "co-op",
      rulesetId,
    );
    campaignIds.push(campaignId);
    await joinCampaignAs(player, campaignId);
    const characterId = await createCharacter(name, campaignId, 0);

    const playerContext = await browser.newContext();
    const gmContext = await browser.newContext();
    const page = await playerContext.newPage();
    const gmPage = await gmContext.newPage();
    try {
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await expect(gmPage.getByRole("tab", { name: "Chat" })).toBeVisible();

      await openSheet(page, characterId, name);
      // Nothing to advance to yet: no experience, Scout not upgraded.
      await expect(page.getByText("Nothing to advance to yet.")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Advance to Ranger" }),
      ).toHaveCount(0);

      // Fill the experience, one earned point at a time.
      await page.getByRole("tab", { name: "Tracks" }).click();
      for (let earned = 1; earned <= COST; earned += 1) {
        await page
          .getByRole("button", { name: "Add 1 Earned Experience" })
          .click();
        await expect(
          page.getByRole("img", {
            name: `${earned} experience earned, 0 spent, ${earned} unspent`,
          }),
        ).toBeVisible();
      }

      // Enough experience, but Scout is not fully upgraded: still no Advance.
      await page.getByRole("tab", { name: "Assets" }).click();
      await expect(
        page.getByRole("button", { name: "Advance to Ranger" }),
      ).toHaveCount(0);

      // Upgrade Scout: mark its other two abilities.
      for (const ability of [2, 3]) {
        await page
          .getByRole("checkbox", { name: `Scout Ability ${ability}`, exact: true })
          .check();
      }
      const advance = page.getByRole("button", { name: "Advance to Ranger" });
      await expect(advance).toBeVisible();
      await expect(page.getByText(`${COST} XP, from Scout`)).toBeVisible();

      // The confirmation says the cost and what happens.
      await advance.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("Advance to Ranger?");
      await expect(dialog).toContainText(`This costs ${COST} XP`);
      await expect(dialog).toContainText("Scout will be marked completed");
      await dialog.getByRole("button", { name: "Advance", exact: true }).click();
      await expect(dialog).toBeHidden();

      // Ranger is added with its starting ability marked; Scout is kept, completed.
      await expect(
        page.getByRole("heading", { name: "Ranger", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("checkbox", { name: "Ranger Ability 1", exact: true }),
      ).toBeChecked();
      await expect(
        page.getByRole("checkbox", { name: "Ranger Ability 2", exact: true }),
      ).not.toBeChecked();
      await expect(
        page.getByRole("heading", { name: "Scout", exact: true }),
      ).toBeVisible();
      await expect(page.getByText("Completed", { exact: true })).toBeVisible();
      await expect(
        page.getByText(`Advanced to Ranger (${COST} XP)`),
      ).toBeVisible();
      // A player cannot undo in a campaign, and Advance is gone.
      await expect(
        page.getByRole("button", { name: "Undo advance to Ranger" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Advance to Ranger" }),
      ).toHaveCount(0);
      expect(await storedState(characterId)).toMatchObject({
        experience: { earned: COST, spent: COST },
        assets: [
          { datasworn_id: SCOUT, completed: true },
          { datasworn_id: RANGER, completed: false },
        ],
      });

      // The note reaches the campaign's chat, live, in the GM's browser.
      const advancedNote = `${name} advanced to Ranger (${COST} XP)`;
      await expect(gmPage.getByText(advancedNote)).toBeVisible();

      // The GM undoes it from the character's card.
      await gmPage.getByRole("tab", { name: "Characters" }).click();
      await gmPage
        .getByRole("button", { name: "Undo advance to Ranger" })
        .click();
      const undoDialog = gmPage.getByRole("dialog");
      await expect(undoDialog).toContainText("Undo this advance?");
      await expect(undoDialog).toContainText(`${COST} XP comes back`);
      await undoDialog
        .getByRole("button", { name: "Undo advance", exact: true })
        .click();
      await expect(undoDialog).toBeHidden();
      await expect(
        gmPage.getByRole("button", { name: "Undo advance to Ranger" }),
      ).toHaveCount(0);

      // Live on the player's sheet: Ranger gone, Scout open again.
      await expect(
        page.getByRole("heading", { name: "Ranger", exact: true }),
      ).toHaveCount(0);
      await expect(page.getByText("Completed", { exact: true })).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Advance to Ranger" }),
      ).toBeVisible();
      expect(await storedState(characterId)).toMatchObject({
        experience: { earned: COST, spent: 0 },
        assets: [{ datasworn_id: SCOUT, completed: false }],
      });

      // And a note says so.
      await gmPage.getByRole("tab", { name: "Chat" }).click();
      await expect(
        gmPage.getByText(
          `The GM undid ${name}'s advance to Ranger: ${COST} XP returned`,
        ),
      ).toBeVisible();
    } finally {
      await playerContext.close().catch(() => {});
      await gmContext.close().catch(() => {});
    }
   } catch (error) {
    console.log(`ADVANCE-DEBUG test1: ${String(error).slice(0, 3000)}`);
    throw error;
   }
  });

  /** A control is at least 44 px each way, as the shared layout check asks of every control. */
  async function expectTouchSize(control: Locator) {
    await expect(control).toBeVisible();
    const size = await control.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }

  test("the advance controls and dialogs pass the layout check at 390x844", async ({
    page,
  }) => {
   try {
    const name = `Hale ${stamp}`;
    // Outside any campaign, so the owner undoes their own latest advance.
    const characterId = await createCharacter(name, null, COST + 2, {
      0: true,
      1: true,
      2: true,
    });

    await page.setViewportSize(PHONE);
    await openSheet(page, characterId, name);
    const advance = page.getByRole("button", { name: "Advance to Ranger" });
    await expect(advance).toBeVisible();
    await expectTouchSize(advance);

    // The confirmation fits, with its buttons at touch size.
    await advance.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`This costs ${COST} XP`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await layoutCheck(
      page,
      dialog.getByRole("button", { name: "Advance", exact: true }),
    );
    await dialog.getByRole("button", { name: "Advance", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Ranger", exact: true }),
    ).toBeVisible();

    // The owner of a lone character undoes its latest advance.
    const undo = page.getByRole("button", { name: "Undo advance to Ranger" });
    await expect(undo).toBeVisible();
    await expectTouchSize(undo);
    await undo.click();
    const undoDialog = page.getByRole("dialog");
    await expect(undoDialog).toContainText("Undo this advance?");
    await page.evaluate(() => window.scrollTo(0, 0));
    await layoutCheck(
      page,
      undoDialog.getByRole("button", { name: "Undo advance", exact: true }),
    );
    await undoDialog
      .getByRole("button", { name: "Undo advance", exact: true })
      .click();
    await expect(undoDialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Ranger", exact: true }),
    ).toHaveCount(0);
    expect(await storedState(characterId)).toMatchObject({
      experience: { earned: COST + 2, spent: 0 },
      assets: [{ datasworn_id: SCOUT, completed: false }],
    });
   } catch (error) {
    console.log(`ADVANCE-DEBUG test2: ${String(error).slice(0, 3000)}`);
    throw error;
   }
  });
});
