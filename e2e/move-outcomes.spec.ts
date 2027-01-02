import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./test";
import { classic } from "@datasworn-community/ironsworn-classic";
import {
  adminClient,
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";
import { shippedOutcomePhrases, type OutcomeLabel } from "./outcomeText";

/**
 * A move shows what its result means (spec #1389, task 1): the move view
 * lists its strong hit, weak hit and miss text, and a move roll's post in
 * chat shows the one its result matched under the roll card. Both ruleset
 * kinds are covered -- a shipped ruleset, whose move text is not this
 * project's to write, and the campaign's own ruleset copy, whose invented
 * move carries invented outcome text so each phrase on screen has one
 * source. On a phone the post's text starts folded behind a tap, and the
 * move view passes the shared layout check at 390x844.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

const MOVE_NAME = "Read the Fog";
const MOVE_TEXT =
  "When you read the fog, envision what you hope to see and roll +wits.";
const STRONG_HIT_TEXT = "You read the fog clean and true.";
const WEAK_HIT_TEXT = "You read the fog, but it costs you.";
const MISS_TEXT = "The fog reads you instead.";

/** The invented move's outcome text, by the result the post names. */
const INVENTED_OUTCOME_TEXT: Record<string, string> = {
  "Strong Hit": STRONG_HIT_TEXT,
  "Weak Hit": WEAK_HIT_TEXT,
  Miss: MISS_TEXT,
};

/**
 * A shipped move's own outcome text, by the result the post names, read
 * from the built-in ruleset data so no published wording is copied here.
 */
const SHIPPED_OUTCOME_TEXT = shippedOutcomePhrases(
  classic.moves.adventure.contents.face_danger
);

type Rec = Record<string, unknown>;

function asRecord(value: unknown): Rec | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : undefined;
}

/**
 * The shipped Ironsworn ruleset with one invented move added to its
 * adventure category: an action roll on +wits whose three outcomes carry
 * invented text. A campaign started on this copy plays by a user ruleset,
 * the second kind a move's outcome text has to work for.
 */
function fogRulesetContent(): Rec {
  const content = JSON.parse(JSON.stringify(classic)) as Rec;
  const adventure = asRecord(asRecord(content.moves)?.adventure);
  const contents = asRecord(adventure?.contents);
  const shipped = asRecord(contents?.face_danger);
  if (!contents || !shipped) {
    throw new Error("e2e: the shipped ruleset no longer holds Face Danger");
  }
  contents.read_the_fog = {
    _id: "move:classic/adventure/read_the_fog",
    type: "move",
    name: MOVE_NAME,
    text: MOVE_TEXT,
    roll_type: "action_roll",
    trigger: {
      text: MOVE_TEXT,
      conditions: [
        {
          _id: "move.condition:classic/adventure/read_the_fog.0",
          method: "player_choice",
          roll_options: [{ using: "stat", stat: "wits" }],
        },
      ],
    },
    outcomes: {
      strong_hit: {
        _id: "move.outcome:classic/adventure/read_the_fog.strong_hit",
        text: STRONG_HIT_TEXT,
      },
      weak_hit: {
        _id: "move.outcome:classic/adventure/read_the_fog.weak_hit",
        text: WEAK_HIT_TEXT,
      },
      miss: {
        _id: "move.outcome:classic/adventure/read_the_fog.miss",
        text: MISS_TEXT,
      },
    },
    oracles: {},
    allow_momentum_burn: true,
    _source: shipped._source,
  };
  return content;
}

test.describe("a move's outcome text", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let shippedCampaignId: string;
  let ownRulesCampaignId: string;
  let phoneCampaignId: string;
  let ownRulesetId: string;
  const campaignIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-move-outcomes-gm");

    shippedCampaignId = await createCampaignAs(
      gm,
      `Shipped moves ${stamp}`,
      "co-op"
    );
    campaignIds.push(shippedCampaignId);

    const { data, error } = await gm.client
      .from("rulesets")
      .insert({
        name: `Fog rules ${stamp}`,
        creator: gm.userId,
        source: "user",
        content: fogRulesetContent(),
        settings: {},
        copied_from: null,
      })
      .select("id")
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not insert the ruleset: ${error?.message}`);
    }
    ownRulesetId = (data as { id: string }).id;
    ownRulesCampaignId = await createCampaignAs(
      gm,
      `Fog rules campaign ${stamp}`,
      "co-op",
      ownRulesetId
    );
    campaignIds.push(ownRulesCampaignId);
    // The phone run gets a channel of its own, so the roll its post is
    // read from is the only roll of that move in the feed.
    phoneCampaignId = await createCampaignAs(
      gm,
      `Fog rules phone ${stamp}`,
      "co-op",
      ownRulesetId
    );
    campaignIds.push(phoneCampaignId);

    // Chat rolls a move as the speaker's character, and the compose bar
    // offers moves only to a member with one. A character in a campaign
    // carries that campaign's ruleset, so each pair is named here.
    const charactersByCampaign: [string, string][] = [
      [shippedCampaignId, "classic"],
      [ownRulesCampaignId, ownRulesetId],
      [phoneCampaignId, ownRulesetId],
    ];
    for (const [campaignId, rulesetId] of charactersByCampaign) {
      const { error: characterError } = await gm.client
        .from("characters")
        .insert({
          id: crypto.randomUUID(),
          owner_id: gm.userId,
          name: "E2E Wren",
          campaign_id: campaignId,
          ruleset_id: rulesetId,
        });
      if (characterError) {
        throw new Error(
          `e2e: could not create the character: ${characterError.message}`
        );
      }
    }
  });

  test.afterAll(async () => {
    for (const id of campaignIds) {
      await deleteCampaignAsAdmin(config, id).catch(() => {});
    }
    if (ownRulesetId) {
      await adminClient(config).from("rulesets").delete().eq("id", ownRulesetId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  /** Opens the chat move picker on `moveName` and shows that move's view. */
  async function openMoveView(page: Page, moveName: string) {
    await page.getByRole("button", { name: "Move", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Make a move" });
    await expect(picker).toBeVisible();
    await picker.getByPlaceholder("Search moves").fill(moveName);
    await picker
      .getByRole("button", { name: new RegExp(moveName) })
      .first()
      .click();
    // The picker's own title becomes the move's, over its view.
    const view = page.getByRole("dialog", { name: moveName });
    await expect(view).toBeVisible();
    return view;
  }

  /** Rolls the open move with `stat`, then sends the roll as a post. */
  async function rollAndSend(page: Page, view: Locator, stat: string) {
    // A move with more than one stat asks which to roll first.
    await view.getByRole("button", { name: new RegExp(`^${stat}`, "i") }).click();
    const rollButton = view.getByRole("button", { name: /^Roll \+/ });
    await expect(rollButton).toBeEnabled();
    await rollButton.click();
    await expect(page.getByText("Rolled. Add text, then send.")).toBeVisible();
    await page
      .getByRole("textbox", { name: /Post in #/ })
      .fill(`Reading the fog ${stamp}`);
    await page.getByRole("button", { name: "Send" }).click();
  }

  /** The posted roll's one-line button, and the result it names. */
  async function postedRoll(page: Page, moveName: string) {
    const oneLiner = page.getByRole("button", {
      name: new RegExp(`^${moveName}: `),
    });
    await expect(oneLiner).toBeVisible();
    const label = await oneLiner.getAttribute("aria-label");
    const result = /^(?:Strong Hit|Weak Hit|Miss)/.exec(
      (label ?? "").replace(`${moveName}: `, "")
    )?.[0];
    if (!result) {
      throw new Error(`e2e: the roll's result is missing from "${label}"`);
    }
    return { oneLiner, result: result as OutcomeLabel };
  }

  test("a shipped ruleset's move lists its outcome text, and a roll's post shows the one it matched", async ({
    page,
  }) => {
    await signInAs(
      page,
      config,
      gm,
      campaignUrl(shippedCampaignId)
    );

    const view = await openMoveView(page, "Face Danger");
    // The move view names each result; the text under each name is the
    // shipped ruleset's own, so these headings are the new part.
    for (const label of ["Strong Hit", "Weak Hit", "Miss"]) {
      await expect(view.getByRole("heading", { name: label, exact: true })).toBeVisible();
    }

    await rollAndSend(page, view, "Wits");
    const { oneLiner, result } = await postedRoll(page, "Face Danger");

    await oneLiner.click();
    await expect(oneLiner).toHaveAttribute("aria-expanded", "true");
    const post = oneLiner.locator("xpath=..");
    await expect(post.getByText(SHIPPED_OUTCOME_TEXT[result])).toBeVisible();
    for (const [label, text] of Object.entries(SHIPPED_OUTCOME_TEXT)) {
      if (label !== result) {
        await expect(post.getByText(text)).toHaveCount(0);
      }
    }
  });

  test("a campaign's own ruleset move shows its outcome text in the move view and on the post", async ({
    page,
  }) => {
    await signInAs(page, config, gm, campaignUrl(ownRulesCampaignId));

    const view = await openMoveView(page, MOVE_NAME);
    // Every outcome this move writes, named and written out.
    for (const [label, text] of Object.entries(INVENTED_OUTCOME_TEXT)) {
      await expect(view.getByRole("heading", { name: label, exact: true })).toBeVisible();
      await expect(view.getByText(text)).toBeVisible();
    }

    await rollAndSend(page, view, "Wits");
    const { oneLiner, result } = await postedRoll(page, MOVE_NAME);

    await oneLiner.click();
    const post = oneLiner.locator("xpath=..");
    await expect(post.getByText(INVENTED_OUTCOME_TEXT[result])).toBeVisible();
    for (const [label, text] of Object.entries(INVENTED_OUTCOME_TEXT)) {
      if (label !== result) {
        await expect(post.getByText(text)).toHaveCount(0);
      }
    }
  });

  test("on a phone the post's outcome text starts folded, and a tap unfolds it", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, campaignUrl(phoneCampaignId));

    const view = await openMoveView(page, MOVE_NAME);
    await rollAndSend(page, view, "Wits");
    const { oneLiner, result } = await postedRoll(page, MOVE_NAME);
    await oneLiner.click();

    // Folded: the text is behind a tap of its own, not on screen yet.
    const post = oneLiner.locator("xpath=..");
    const outcomeText = post.getByText(INVENTED_OUTCOME_TEXT[result]);
    const outcomeName = result.toLowerCase();
    const show = post.getByRole("button", {
      name: `Show ${outcomeName} text`,
      exact: true,
    });
    await expect(show).toBeVisible();
    await expect(show).toHaveAttribute("aria-expanded", "false");
    await expect(outcomeText).toBeHidden();

    await show.click();
    await expect(outcomeText).toBeVisible();
    const hide = post.getByRole("button", {
      name: `Hide ${outcomeName} text`,
      exact: true,
    });
    await expect(hide).toHaveAttribute("aria-expanded", "true");

    // The tap target is a phone's smallest, 44 px each way. The campaign
    // screen is not a setup screen, so the theme's 44 px rule does not
    // reach it: this control is measured here, and the shared layout check
    // runs over the move view's own screen below.
    await expect
      .poll(async () => {
        const box = await hide.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll here, not a one-shot
        return box ? Math.round(Math.min(box.width, box.height)) : 0;
      })
      .toBeGreaterThanOrEqual(44);
  });

  test("on a phone the move view's outcome text passes the shared layout check", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, `/rulesets/${ownRulesetId}`);

    // The move view opens in place under the row's name.
    const filter = page.getByRole("textbox", { name: "Filter Moves" });
    await filter.fill(MOVE_NAME);
    const row = page.getByRole("button", { name: MOVE_NAME, exact: true });
    await expect(row).toBeVisible();
    await row.click();

    for (const [label, text] of Object.entries(INVENTED_OUTCOME_TEXT)) {
      await expect(page.getByRole("heading", { name: label, exact: true })).toBeVisible();
      await expect(page.getByText(text)).toBeVisible();
    }

    const addMove = page.getByRole("button", { name: "Add move" });
    await expect(addMove).toBeVisible();
    await layoutCheck(page, addMove);
  });
});
