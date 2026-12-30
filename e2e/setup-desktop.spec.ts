import { test } from "./test";
import { createPerson, stackConfig } from "./fixtures";
import {
  cleanupWorld,
  driveAdventuresPageToFirstNpc,
  driveAdventureBuilder,
  driveAdventureLore,
  driveAdventurePlace,
  driveAdventureRandomTable,
  driveHomeAndMenu,
  driveJoinPage,
  driveNewCampaignSteps,
  driveRulesetAsset,
  driveRulesetBuilder,
  driveRulesetMove,
  driveRulesetOracleTable,
  driveRulesetsPageAndNewRuleset,
  startStandInModel,
  stopStandInModel,
  type SetupPassWorld,
  type StandInModel,
} from "./setupPassSteps";

/**
 * The desktop setup pass (#754, spec #707): at 1440x900, visit the
 * same setup screens as the phone pass — campaigns home and the
 * main menu rail, a new ruleset and its move, oracle table and
 * asset hand forms, a new adventure from its empty state through
 * its NPC, place, lore and random table forms, both builders (the
 * stand-in model), the four New campaign steps from the adventure,
 * and the join page as a second user — running the shared layout
 * check, without its touch-size part, on every screen visited.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const DESKTOP = { width: 1440, height: 900 };

test.describe("the setup pass at 1440x900", () => {
  let world: SetupPassWorld;
  let standIn: StandInModel | null = null;

  test.beforeAll(async () => {
    const config = stackConfig();
    const gm = await createPerson(config, "e2e-setup-desktop-gm");
    const player = await createPerson(config, "e2e-setup-desktop-player");
    const stamp = Date.now();
    world = {
      config,
      gm,
      player,
      stamp,
      rulesetIds: [],
      playsetNames: [],
      campaignIds: [],
      adventureId: "",
      adventureName: `The Drowned Coast ${stamp}`,
      rulesetId: "",
      rulesetName: `Saltmere rules ${stamp}`,
      campaignId: "",
      campaignName: `Saltmere sessions ${stamp}`,
      usedRulesetCopyFallback: false,
    };
    standIn = await startStandInModel(config);
  });

  test.afterAll(async () => {
    try {
      if (standIn) {
        await stopStandInModel(standIn);
      }
    } finally {
      if (world) {
        await cleanupWorld(world);
      }
    }
  });

  const opts = { touchSize: false, viewport: DESKTOP };

  test("the campaigns home and the main menu rail pass the layout check", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveHomeAndMenu(page, world, opts);
  });

  test("the Rulesets page and New ruleset pass the layout check", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveRulesetsPageAndNewRuleset(page, world, opts);
  });

  test("a move saved by hand passes the layout check", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await driveRulesetMove(page, world, opts);
  });

  test("an oracle table saved by hand passes the layout check", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveRulesetOracleTable(page, world, opts);
  });

  test("an asset saved by hand passes the layout check", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await driveRulesetAsset(page, world, opts);
  });

  test("the Adventures page, the empty adventure and its first NPC pass the layout check", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveAdventuresPageToFirstNpc(page, world, opts);
  });

  test("a place saved by hand passes the layout check", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await driveAdventurePlace(page, world, opts);
  });

  test("a lore entry saved by hand passes the layout check", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveAdventureLore(page, world, opts);
  });

  test("a random table saved by hand passes the layout check", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveAdventureRandomTable(page, world, opts);
  });

  test("the adventure builder passes the layout check and answers via the stand-in model", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveAdventureBuilder(page, world, opts);
  });

  test("the ruleset builder passes the layout check and answers via the stand-in model", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveRulesetBuilder(page, world, opts);
  });

  test("the four New campaign steps from the adventure pass the layout check", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveNewCampaignSteps(page, world, opts);
  });

  test("the join page passes the layout check and joins as a second user", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await driveJoinPage(page, world, opts);
  });
});
