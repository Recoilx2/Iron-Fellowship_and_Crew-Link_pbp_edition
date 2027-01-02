import { test } from "./test";
import { stackConfig } from "./fixtures";
import {
  cleanupWorld,
  createSetupWorld,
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
 * The shared setup pass suite (ticket #1296): the phone and desktop
 * setup specs used to hold the same 13 tests twice, differing only
 * in the viewport, the layout check's touch-size part and the
 * world/person tags. This one definition runs at whichever size the
 * calling spec passes; `setup-desktop.spec.ts` and
 * `setup-phone.spec.ts` each call it once, so every test still runs
 * at both sizes and a new step lands in both passes at once.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

export interface SetupPassSpecOptions {
  /** The describe block's label, naming the size it runs at. */
  label: string;
  viewport: { width: number; height: number };
  touchSize: boolean;
  gmTag: string;
  playerTag: string;
  /** The first test's title: the main menu is a rail on desktop, a drawer on a phone. */
  homeAndMenuTitle: string;
}

export function setupPassSuite(options: SetupPassSpecOptions): void {
  const { viewport, touchSize } = options;
  const opts = { touchSize, viewport };

  test.describe(options.label, () => {
    let world: SetupPassWorld;
    let standIn: StandInModel | null = null;

    test.beforeAll(async () => {
      const config = stackConfig();
      world = await createSetupWorld(
        config,
        options.gmTag,
        options.playerTag,
        Date.now()
      );
      standIn = await startStandInModel(options.gmTag);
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

    test(options.homeAndMenuTitle, async ({ page }) => {
      await page.setViewportSize(viewport);
      await driveHomeAndMenu(page, world, opts);
    });

    test("the Rulesets page and New ruleset pass the layout check", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveRulesetsPageAndNewRuleset(page, world, opts);
    });

    test("a move saved by hand passes the layout check", async ({ page }) => {
      await page.setViewportSize(viewport);
      await driveRulesetMove(page, world, opts);
    });

    test("an oracle table saved by hand passes the layout check", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveRulesetOracleTable(page, world, opts);
    });

    test("an asset saved by hand passes the layout check", async ({ page }) => {
      await page.setViewportSize(viewport);
      await driveRulesetAsset(page, world, opts);
    });

    test("the Adventures page, the empty adventure and its first NPC pass the layout check", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveAdventuresPageToFirstNpc(page, world, opts);
    });

    test("a place saved by hand passes the layout check", async ({ page }) => {
      await page.setViewportSize(viewport);
      await driveAdventurePlace(page, world, opts);
    });

    test("a lore entry saved by hand passes the layout check", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveAdventureLore(page, world, opts);
    });

    test("a random table saved by hand passes the layout check", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveAdventureRandomTable(page, world, opts);
    });

    test("the adventure builder passes the layout check and answers via the stand-in model", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveAdventureBuilder(page, world, opts);
    });

    test("the ruleset builder passes the layout check and answers via the stand-in model", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveRulesetBuilder(page, world, opts);
    });

    test("the four New campaign steps from the adventure pass the layout check", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveNewCampaignSteps(page, world, opts);
    });

    test("the join page passes the layout check and joins as a second user", async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await driveJoinPage(page, world, opts);
    });
  });
}
