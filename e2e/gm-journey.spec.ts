import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  signInAs,
  stackConfig,
  type StackConfig,
} from "./fixtures";
import {
  cleanupWorld,
  createSetupWorld,
  driveAdventureLore,
  driveAdventurePlace,
  driveAdventureRandomTable,
  driveAdventuresPageToFirstNpc,
  driveRulesetMove,
  driveRulesetsPageAndNewRuleset,
  type SetupPassWorld,
} from "./setupPassSteps";

/**
 * The GM's journey from sign-in through the new setup screens to a
 * campaign a player joins (spec #707, ticket #755; retro of spec
 * #250, bug #699). #250 ran 41 tickets with no hands-on test, and a
 * Playwright walkthrough then found 19 problems, two of them
 * blockers the browser tests missed, because no test followed a
 * user's path through the slices. This spec is that path, extended
 * (#702's project rule: the last ticket before the ship PR extends
 * the journey rather than adding a second one). A fresh GM signs
 * in, makes a ruleset with New ruleset and adds a move by hand on
 * its page, makes an adventure by hand -- suggested ruleset, an
 * NPC with rank and voice, a place, a lore entry, a random table,
 * the introduction -- starts a campaign from it in the four steps
 * with the rules step on the suggested ruleset and the adventure
 * named, copies the join link, opens the campaign, finds the NPC,
 * the new move and the table in play, and posts in character. A
 * second fresh user opens the join link, presses Join while the
 * join request is held so "Joining…" is seen for certain, lands in
 * the campaign, and finds it first on their own campaigns home.
 *
 * Every wait is on something the user sees (a heading, the
 * progress, the campaign's name); nothing here sleeps. On every
 * screen visited the page text must show no Guide and no playset
 * (#724, #753). The hand steps are the setup passes' proven
 * drivers (#754, e2e/setupPassSteps.ts), reused rather than
 * rewritten; the suggested-ruleset, introduction, campaign-steps
 * and held-join glue is this spec's own, from the specs that
 * proved each screen alone.
 *
 * Nothing here may skip: setup throws without a running stack
 * copy, so a misconfigured run fails instead of passing silently.
 */

const DESKTOP = { width: 1440, height: 900 };
const MOVE_NAME = "Read the Tides";
const TABLE_NAME = "Harbour rumours";
const NPC_NAME = "Harbour master Ilse";
const INTRODUCTION_TEXT =
  "Saltmere keeps its lights lit for boats that owe the harbour " +
  "a favour, and collects every debt at the tide gate.";

/**
 * The wording guard (#724, #753): no screen this journey visits
 * shows the old words "Guide" or "playset" in its visible text.
 * Called right after each screen's heading assertion, so the text
 * read is that screen's, not a loading blank.
 */
async function expectNoGuideOrPlayset(page: Page): Promise<void> {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/\bGuide\b/);
  expect(text.toLowerCase()).not.toContain("playset");
}

/** No app error toast is showing (the #699 symptom). */
async function expectNoErrorToast(page: Page): Promise<void> {
  await expect(
    page.locator(".notistack-SnackbarContainer .MuiAlert-filledError"),
  ).toHaveCount(0);
}

test.describe("gm journey", () => {
  let config: StackConfig;
  let world: SetupPassWorld;

  test.beforeAll(async () => {
    config = stackConfig();
    world = await createSetupWorld(
      config,
      "e2e-journey-gm",
      "e2e-journey-player",
      Date.now(),
    );
  });

  test.afterAll(async () => {
    if (world) {
      await cleanupWorld(world);
    }
  });

  test("a new GM goes from sign-in through a hand-made ruleset and adventure to a campaign a player joins by link", async ({
    page,
  }) => {
    // The whole path in one test needs far longer than the 90 s
    // suite default; every step still waits on visible state.
    test.setTimeout(600_000);
    await page.setViewportSize(DESKTOP);
    const opts = { touchSize: false, viewport: DESKTOP };

    // 1. The fresh GM signs in and lands on the campaigns home.
    await signInAs(page, config, world.gm, "/");
    await expect(
      page.getByRole("heading", { name: /Welcome back/ }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);

    // 2. A ruleset made with New ruleset, and a move added by hand
    // on its page (the setup pass's proven drive).
    await driveRulesetsPageAndNewRuleset(page, world, opts);
    await expectNoGuideOrPlayset(page);
    await driveRulesetMove(page, world, opts);
    await expect(
      page.getByRole("button", { name: MOVE_NAME, exact: true }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);

    // 3. An adventure made by hand. The pass driver creates it and
    // saves its first NPC (Harbour master Ilse, with rank and
    // voice) from the empty state; then the creator sets its
    // suggested ruleset to the new ruleset, saving on change.
    await driveAdventuresPageToFirstNpc(page, world, opts);
    const npcsPanel = page.locator("#playset-section-npcs");
    await expect(
      npcsPanel.getByRole("heading", { name: NPC_NAME }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);

    const suggestedPicker = page.getByLabel("Suggested ruleset", {
      exact: true,
    });
    await expect(suggestedPicker).toBeVisible();
    await suggestedPicker.click();
    await page
      .getByRole("option", { name: new RegExp(world.rulesetName) })
      .click();
    await expect
      .poll(
        async () => {
          const { data, error } = await adminClient(config)
            .from("playsets")
            .select("suggested_ruleset_id")
            .eq("id", world.adventureId)
            .maybeSingle();
          if (error) throw error;
          return data?.suggested_ruleset_id;
        },
        { timeout: 15_000 },
      )
      .toBe(world.rulesetId);
    await expectNoGuideOrPlayset(page);

    // The place, the lore entry and the random table, each saved
    // by hand through its form.
    await driveAdventurePlace(page, world, opts);
    await expect(
      page
        .locator("#playset-section-locations")
        .getByRole("heading", { name: "Saltmere harbour" }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);
    await driveAdventureLore(page, world, opts);
    await expect(
      page
        .locator("#playset-section-lore")
        .getByRole("heading", { name: "The drowned bell" }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);
    await driveAdventureRandomTable(page, world, opts);
    await expect(
      page
        .locator("#playset-section-tables")
        .getByRole("heading", { name: TABLE_NAME, exact: true }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);

    // The introduction, written in its editor on the adventure
    // page; the save is proven by the stored row, as in the
    // playset-page spec.
    await signInAs(page, config, world.gm, `/adventures/${world.adventureId}`);
    await expect(
      page.getByRole("heading", { name: world.adventureName, exact: true }),
    ).toBeVisible();
    const introduction = page.getByRole("textbox", { name: "Introduction" });
    await introduction.click();
    await introduction.fill(INTRODUCTION_TEXT);
    await introduction.blur();
    await expect
      .poll(
        async () => {
          const { data, error } = await adminClient(config)
            .from("playsets")
            .select("introduction")
            .eq("id", world.adventureId)
            .maybeSingle();
          if (error) throw error;
          return data?.introduction;
        },
        { timeout: 15_000 },
      )
      .toBe(INTRODUCTION_TEXT);
    await expectNoGuideOrPlayset(page);

    // 4. A campaign from the adventure, in the four steps: the
    // title names the adventure, the rules step starts on the
    // suggested ruleset, and step 4's join link is copied.
    await signInAs(page, config, world.gm, `/adventures/${world.adventureId}`);
    const startCampaign = page.getByRole("link", {
      name: "Start campaign",
      exact: true,
    });
    await expect(startCampaign).toBeVisible();
    await startCampaign.click();
    await expect(
      page.getByRole("heading", {
        name: `New campaign from ${world.adventureName}`,
        level: 1,
      }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/campaigns\/new\?adventure=[^&]+/);
    await expectNoGuideOrPlayset(page);

    await page.getByLabel("Campaign name").fill(world.campaignName);
    await page.getByRole("button", { name: "Next: Rules" }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    const rulesetRadio = page.getByRole("radio", {
      name: new RegExp(world.rulesetName),
    });
    await expect(rulesetRadio).toBeChecked();
    await expectNoGuideOrPlayset(page);
    await page.getByRole("button", { name: "Next: Adventure" }).click();

    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    const adventureRadio = page.getByRole("radio", {
      name: new RegExp(world.adventureName),
    });
    await expect(adventureRadio).toBeChecked();
    await expect(
      page.getByText(new RegExp(`Suggests ${world.rulesetName}`)),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);
    await page.getByRole("button", { name: "Next: Invite" }).click();

    await expect(page.getByText("Step 4 of 4")).toBeVisible();
    await page.getByRole("button", { name: "Create campaign" }).click();
    const joinField = page.getByLabel("Join link");
    await expect(joinField).toHaveValue(/\/campaigns\/[^/]+\/join$/, {
      timeout: 30_000,
    });
    const joinLink = await joinField.inputValue();
    world.campaignId = new URL(joinLink).pathname.split("/")[2] ?? "";
    expect(world.campaignId).not.toBe("");
    world.campaignIds.push(world.campaignId);

    await page
      .context()
      .grantPermissions(["clipboard-write", "clipboard-read"]);
    await joinField.scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Copy" }).click();
    await expect
      .poll(async () => page.evaluate(() => navigator.clipboard.readText()), {
        timeout: 10_000,
      })
      .toBe(joinLink);
    await expectNoGuideOrPlayset(page);

    // 5. The campaign opens with the GM's tools, the new move in
    // its sidebar, the adventure's NPC in play, and the copied
    // table rolling from the oracles list.
    await page.getByRole("button", { name: "Open the campaign" }).click();
    await expect(
      page.getByRole("heading", { name: world.campaignName }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);

    // The creator is the campaign's GM (#699): the Assistant
    // button renders only for a campaign GM, and the settings
    // menu carries the GM's items. No control ends in an error
    // toast.
    await expect(
      page.getByRole("button", { name: "Assistant" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Campaign Settings" }).click();
    const menu = page.getByRole("menu");
    await expect(
      menu.getByRole("menuitem", { name: "Edit Campaign" }),
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: "Step down as GM" }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Mark self as Guide" }),
    ).toHaveCount(0);
    await expectNoErrorToast(page);

    // The hand-made move is in the campaign's moves sidebar,
    // under the campaign's own ruleset.
    const moveFilter = page.getByRole("textbox", { name: "Filter Moves" });
    await moveFilter.fill(MOVE_NAME);
    await expect(
      page.getByRole("button", { name: MOVE_NAME, exact: true }),
    ).toBeVisible();
    await moveFilter.fill("");
    await expectNoGuideOrPlayset(page);

    // The adventure's NPC is in the campaign.
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(NPC_NAME).first()).toBeVisible();
    await expectNoGuideOrPlayset(page);

    // The GM's one campaign character, seeded the way the chat
    // specs seed a player's: the in-character composer posts as
    // the active character. The insert names the campaign's
    // ruleset, which the database refuses to mismatch (#285) --
    // here the hand-made ruleset itself.
    const characterName = "E2E Journey Kira";
    const { error: characterError } = await world.gm.client
      .from("characters")
      .insert({
        owner_id: world.gm.userId,
        name: characterName,
        campaign_id: world.campaignId,
        ruleset_id: world.rulesetId,
      });
    if (characterError) {
      throw new Error(
        `e2e: could not create the GM's character: ${characterError.message}`,
      );
    }
    await page.reload();
    await expect(
      page.getByRole("heading", { name: world.campaignName }),
    ).toBeVisible();

    // The copied random table rolls from the campaign's oracles
    // list (#372), and the first post in character carries the
    // roll with its text.
    await sections.getByRole("tab", { name: "Chat", exact: true }).click();
    await page.getByRole("button", { name: "Oracles", exact: true }).click();
    const oracles = page.getByRole("dialog");
    await expect(oracles).toBeVisible();
    await oracles.getByPlaceholder("Search oracles").fill(TABLE_NAME);
    await expect(oracles.getByText(TABLE_NAME)).toBeVisible();
    await expectNoGuideOrPlayset(page);
    await oracles.getByText(TABLE_NAME).click();
    await expect(page.getByText("Rolled. Add text, then send.")).toBeVisible();

    const stamp = Date.now();
    const text = `The lantern is still lit ${stamp}`;
    await page.getByRole("textbox", { name: /Post in #/ }).fill(text);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await expect(page.getByText(characterName).first()).toBeVisible();
    await expect(
      page.getByText(
        /A ferryman wants a favour|A gull follows|harbormaster asks|oilskin maps|bell tolls from under|tide gate closes/,
      ).first(),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);
    await expectNoErrorToast(page);

    // 6. The player opens the copied join link. The join request
    // is held at the route until "Joining…" has been seen, so the
    // progress state is checked for certain, never by timing;
    // releasing it lands the player in the campaign.
    let releaseJoin: () => void = () => undefined;
    const joinGate = new Promise<void>((resolve) => {
      releaseJoin = resolve;
    });
    await page.route("**/rpc/join_campaign", async (route) => {
      await joinGate;
      await route.continue();
    });

    const joinPath = new URL(joinLink).pathname;
    await signInAs(page, config, world.player, joinPath);
    await expect(
      page.getByRole("heading", { name: `Join ${world.campaignName}` }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);
    await page
      .getByRole("button", { name: `Join ${world.campaignName}`, exact: true })
      .click();
    const joining = page.getByRole("button", { name: "Joining…" });
    await expect(joining).toBeVisible();
    await expect(joining).toBeDisabled();
    releaseJoin();
    await expect(page).toHaveURL(new RegExp(`/campaigns/${world.campaignId}`));
    await expect(
      page.getByRole("heading", { name: world.campaignName }),
    ).toBeVisible();
    await expectNoGuideOrPlayset(page);

    // The player finds the campaign first on their own campaigns
    // home, with Continue opening it.
    await signInAs(page, config, world.player, "/");
    await expect(
      page.getByRole("heading", { name: /Welcome back/ }),
    ).toBeVisible();
    await expect(page.getByText(world.campaignName).first()).toBeVisible();
    const heroContinue = page
      .getByRole("link", { name: "Continue" })
      .first();
    await expect(heroContinue).toHaveAttribute(
      "href",
      `/campaigns/${world.campaignId}`,
    );
    await expectNoGuideOrPlayset(page);
    await expectNoErrorToast(page);
  });
});
