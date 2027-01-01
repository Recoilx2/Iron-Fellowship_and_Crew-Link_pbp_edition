import { test, expect } from "./test";
import type { Locator, Page } from "@playwright/test";
import {
  adminClient,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";

/**
 * The rulesets page (spec #247, ticket #288): every signed-in user sees the
 * catalogue. Delete and Import over are not on its rows (spec #707, ticket
 * #761): they sit in the "More actions" menu on a ruleset's own page,
 * offered to its creator and nobody else. Deleting an unused own ruleset
 * confirms, removes it and returns to Rulesets; deleting one a campaign
 * uses is refused in a dialog naming the campaign, and keeps it. The page
 * is linked from the main settings menu (decision #299). A user ruleset
 * names its creator; an orphaned one (its creator deleted) is marked
 * "creator removed" (#305, #455).
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const SOURCE = {
  title: "E2E rulesets page",
  url: "https://example.com/e2e-rulesets-page",
  license: "https://creativecommons.org/licenses/by/4.0",
  date: "2026-11-27",
  authors: [{ name: "E2E" }],
};

/**
 * A small valid Datasworn ruleset with one move. A ruleset's own page
 * loads its content into the rules store, so the seeded rows must be
 * valid, not a stub.
 */
function validPackage(title: string) {
  return {
    _id: "e2e_rulesets_page",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title,
    url: SOURCE.url,
    license: SOURCE.license,
    date: SOURCE.date,
    authors: SOURCE.authors,
    rules: {
      stats: {},
      condition_meters: {},
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    oracles: {},
    moves: {
      sea_moves: {
        _id: "move_category:e2e_rulesets_page/sea_moves",
        type: "move_category",
        name: "Sea moves",
        _source: SOURCE,
        contents: {
          cast_off: {
            _id: "move:e2e_rulesets_page/sea_moves/cast_off",
            type: "move",
            roll_type: "no_roll",
            name: "Cast Off",
            _source: SOURCE,
            text: "When you cast off, take a breath.",
            trigger: { text: "When you cast off", conditions: [] },
            allow_momentum_burn: false,
            outcomes: null,
          },
        },
        collections: {},
      },
    },
    assets: {},
  };
}

test.describe("rulesets page", () => {
  // Deleting an in-use ruleset is refused 409, which is what this spec
  // asserts; the browser logs that refused request. Declared here, for
  // this spec only (#986).
  test.use({
    allowedConsoleStatuses: {
      statuses: [
        {
          status: 409,
          reason:
            "this spec clicks Delete on an in-use ruleset and asserts the refusal the server answers 409; the browser logs that refused request",
        },
      ],
    },
  });
  let config: StackConfig;
  let gm: E2EPerson;
  let otherPerson: E2EPerson;
  let ownRulesetId = "";
  let inUseRulesetId = "";
  let otherRulesetId = "";
  let orphanRulesetId = "";
  let campaignId = "";
  const stamp = Date.now();
  const ownName = `E2E Own Ruleset ${stamp}`;
  const inUseName = `E2E In-use Ruleset ${stamp}`;
  const otherName = `E2E Other Ruleset ${stamp}`;
  const orphanName = `E2E Orphan Ruleset ${stamp}`;
  const campaignName = `E2E Rulesets Campaign ${stamp}`;
  // A person's tag is their profile display name (see fixtures).
  const otherTag = "e2e-rulesets-other";

  async function createUserRuleset(
    person: E2EPerson,
    name: string
  ): Promise<string> {
    const { data, error } = await person.client
      .from("rulesets")
      .insert({
        name,
        creator: person.userId,
        source: "user",
        content: validPackage(name),
        settings: {},
      })
      .select()
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not create ruleset: ${error?.message}`);
    }
    return data.id;
  }

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-page");
    ownRulesetId = await createUserRuleset(gm, ownName);
    inUseRulesetId = await createUserRuleset(gm, inUseName);
    otherPerson = await createPerson(config, otherTag);
    otherRulesetId = await createUserRuleset(otherPerson, otherName);
    // Deleting the creator clears the row's creator link (#305): the row
    // stays, orphaned, with nobody able to edit or delete it.
    const gonePerson = await createPerson(config, "e2e-rulesets-gone");
    orphanRulesetId = await createUserRuleset(gonePerson, orphanName);
    await deletePerson(config, gonePerson.userId);
    const { data, error } = await gm.client.rpc("create_campaign", {
      cname: campaignName,
      ctype: "co-op",
      cruleset: inUseRulesetId,
    });
    if (error || !data) {
      throw new Error(`e2e: could not create campaign: ${error?.message}`);
    }
    campaignId = Array.isArray(data) ? data[0] : data;
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    for (const rulesetId of [ownRulesetId, inUseRulesetId]) {
      if (rulesetId) {
        await gm.client.from("rulesets").delete().eq("id", rulesetId);
      }
    }
    if (otherPerson && otherRulesetId) {
      await otherPerson.client
        .from("rulesets")
        .delete()
        .eq("id", otherRulesetId);
    }
    if (orphanRulesetId) {
      // No creator remains who could delete it, so the service key does.
      await adminClient(config)
        .from("rulesets")
        .delete()
        .eq("id", orphanRulesetId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("lists the catalogue, offers delete only to the creator, and refuses an in-use ruleset", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");

    await expect(
      page.getByRole("heading", { name: "Rulesets", exact: true })
    ).toBeVisible();
    // The built-ins are listed for every signed-in user.
    await expect(
      page.getByRole("heading", { name: "Ironsworn", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    await expect(
      page.getByText("Built-in", { exact: true }).first()
    ).toBeVisible();

    // User rulesets name their creator; the orphaned one is marked.
    await expect(
      page.getByRole("heading", { name: otherName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: orphanName, exact: true })
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: ownName })
        .getByText(`User ruleset by ${gm.tag}`)
    ).toBeVisible();
    await expect(page.getByText(`User ruleset by ${otherTag}`)).toBeVisible();
    await expect(page.getByText(/creator removed/)).toBeVisible();
    // A row offers no Delete or Import over, whoever made the ruleset.
    await expect(
      page.getByRole("button", { name: /^(Delete|Import over)/ })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Copy ${ownName}` })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Export ${ownName}` })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: `Open builder for ${ownName}` })
    ).toBeVisible();
  });

  // A menu grows in as it opens, so its items measure small until the
  // animation ends: wait for every running animation before measuring.
  async function settleAnimations(page: Page): Promise<void> {
    await page.evaluate(() =>
      // A cancelled animation rejects its promise; either way it is over.
      Promise.allSettled(
        document
          .getAnimations()
          // A spinner or loading bar repeats for ever and never finishes.
          .filter(
            (animation) =>
              animation.effect?.getComputedTiming().iterations !== Infinity
          )
          .map((animation) => animation.finished)
      )
    );
  }

  // The shared layout check measures the page, not an open dialog (a
  // dialog's title overlaps the page behind it by design), so a dialog's
  // buttons are checked here: at least 44 px each way, from their styles,
  // and no sideways scroll.
  async function expectTouchSized(button: Locator): Promise<void> {
    await expect(button).toHaveCSS("min-height", "44px");
    await expect(button).toHaveCSS("min-width", "44px");
  }

  async function expectNoSidewaysScroll(page: Page): Promise<void> {
    const wider = await page.evaluate(
      () =>
        Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth
        ) > document.documentElement.clientWidth
    );
    expect(wider).toBe(false);
  }

  async function openDelete(page: Page): Promise<void> {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  }

  test("Delete on a ruleset a campaign plays by names the campaign and deletes nothing", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    await page
      .getByRole("heading", { name: inUseName, exact: true })
      .getByRole("link")
      .click();
    await expect(
      page.getByRole("heading", { name: inUseName, level: 1, exact: true })
    ).toBeVisible();

    await openDelete(page);

    const refusal = page.getByRole("dialog");
    await expect(refusal).toContainText(`${campaignName} uses this ruleset`);
    await expect(refusal.getByRole("button")).toHaveCount(1);
    await refusal.getByRole("button", { name: "OK", exact: true }).click();
    await expect(refusal).toHaveCount(0);

    // Nothing was deleted: the row is still there, on the list.
    const { data } = await gm.client
      .from("rulesets")
      .select("id")
      .eq("id", inUseRulesetId);
    expect(data ?? []).toHaveLength(1);
  });

  test("Delete on an unused ruleset confirms, deletes it and returns to Rulesets", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/rulesets/${ownRulesetId}`);
    await expect(
      page.getByRole("heading", { name: ownName, level: 1, exact: true })
    ).toBeVisible();

    await openDelete(page);
    const confirm = page.getByRole("dialog");
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeVisible();
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page).toHaveURL(/\/rulesets$/);
    await expect(
      page.getByRole("heading", { name: ownName, exact: true })
    ).toHaveCount(0);
  });

  test("only the creator is offered More actions on a ruleset's page", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/rulesets/${otherRulesetId}`);
    await expect(
      page.getByRole("heading", { name: otherName, level: 1, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "More actions" })
    ).toHaveCount(0);

    await signInAs(page, config, gm, "/rulesets/classic");
    await expect(
      page.getByRole("heading", { name: "Ironsworn", level: 1, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "More actions" })
    ).toHaveCount(0);
  });

  test("on a phone the menu's items and the dialogs' buttons are at least 44 px and nothing is wider than the screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, config, gm, `/rulesets/${inUseRulesetId}`);
    await expect(
      page.getByRole("heading", { name: inUseName, level: 1, exact: true })
    ).toBeVisible();

    // The shared layout check: no sideways scroll, and every visible
    // control (menu items and dialog buttons included) at least 44 px.
    // Found by its label, not its role: an open menu or dialog hides the
    // page behind it from the accessibility tree.
    const more = page.locator('button[aria-label="More actions"]');
    await layoutCheck(page, more);
    await more.click();
    await expect(
      page.getByRole("menuitem", { name: "Import over" })
    ).toBeVisible();
    await settleAnimations(page);
    await layoutCheck(page, more);
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();

    const refusal = page.getByRole("dialog");
    await expect(refusal).toContainText("uses this ruleset");
    await settleAnimations(page);
    await expectNoSidewaysScroll(page);
    await expectTouchSized(refusal.getByRole("button", { name: "OK" }));
    await refusal.getByRole("button", { name: "OK" }).click();
    await expect(refusal).toHaveCount(0);

    // Its own unused ruleset, so no other test's ruleset is in play.
    const phoneName = `E2E Phone Ruleset ${stamp}`;
    const phoneRulesetId = await createUserRuleset(gm, phoneName);
    try {
      await page.goto(`/rulesets/${phoneRulesetId}`);
      await expect(
        page.getByRole("heading", { name: phoneName, level: 1, exact: true })
      ).toBeVisible();
      await openDelete(page);
      await expect(
        page.getByRole("dialog").getByRole("button", { name: "Cancel" })
      ).toBeVisible();
      await settleAnimations(page);
      await expectNoSidewaysScroll(page);
      const confirm = page.getByRole("dialog");
      await expectTouchSized(confirm.getByRole("button", { name: "Cancel" }));
      await expectTouchSized(
        confirm.getByRole("button", { name: "Delete", exact: true })
      );
    } finally {
      await gm.client.from("rulesets").delete().eq("id", phoneRulesetId);
    }
  });

  test("the main menu links to the rulesets page", async ({ page }) => {
    await signInAs(page, config, gm, "/campaigns");
    await page
      .locator("nav")
      .first()
      .getByRole("link", { name: "Rulesets", exact: true })
      .click();
    await expect(page).toHaveURL(/\/rulesets$/);
    await expect(
      page.getByRole("heading", { name: "Rulesets", exact: true })
    ).toBeVisible();
  });
});
