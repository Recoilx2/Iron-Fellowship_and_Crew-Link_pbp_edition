import { test, expect } from "./test";
import {
  adminClient,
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
 * Where a ruleset is used (spec #707, ticket #728): the creator of a
 * ruleset that campaigns play by reads, directly under the page's header,
 * "1 campaign uses this ruleset; changes apply to it" (or "N campaigns use
 * this ruleset; changes apply to them"), and with no campaign reads no
 * notice. Another person, even a player in a campaign on the ruleset,
 * sees none. A creator in one of the campaigns and not in two others sees
 * that campaign's name and "2 other campaigns". On a phone the shared
 * layout check passes with the page's main action in view on load.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

/** A small valid Datasworn ruleset with no moves, tables or assets. */
function emptyPackage(title: string) {
  return {
    _id: "e2e_usage",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title,
    url: "https://example.com/e2e-usage",
    license: "https://creativecommons.org/licenses/by/4.0",
    date: "2026-11-27",
    authors: [{ name: "E2E" }],
    rules: {
      stats: {},
      condition_meters: {},
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    oracles: {},
    moves: {},
    assets: {},
  };
}

test.describe("a ruleset's usage notice", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let player: E2EPerson;
  const rulesetIds: string[] = [];
  const campaignIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-usage-creator");
    player = await createPerson(config, "e2e-usage-player");
  });

  test.afterAll(async () => {
    for (const id of campaignIds) {
      await deleteCampaignAsAdmin(config, id).catch(() => {});
    }
    for (const id of rulesetIds) {
      await adminClient(config).from("rulesets").delete().eq("id", id);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (player) {
      await deletePerson(config, player.userId).catch(() => {});
    }
  });

  /** A user ruleset the creator made, as a copy does. */
  async function createRuleset(name: string): Promise<string> {
    const { data, error } = await creator.client
      .from("rulesets")
      .insert({
        name,
        creator: creator.userId,
        source: "user",
        content: emptyPackage(name),
        settings: {},
      })
      .select("id")
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not make a ruleset: ${error?.message}`);
    }
    rulesetIds.push(data.id as string);
    return data.id as string;
  }

  async function playBy(
    person: E2EPerson,
    name: string,
    rulesetId: string
  ): Promise<string> {
    const id = await createCampaignAs(person, name, "co-op", rulesetId);
    campaignIds.push(id);
    return id;
  }

  const notice = (page: import("@playwright/test").Page) =>
    page.getByRole("status").filter({ hasText: "this ruleset; changes apply" });

  test("the creator of a ruleset one campaign plays by sees the one-campaign sentence under the header, above the tabs", async ({
    page,
  }) => {
    const rulesetId = await createRuleset(`Hearth rules ${stamp}`);
    await playBy(player, `Saltmere sessions ${stamp}`, rulesetId);

    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);

    const banner = notice(page);
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(
      "1 campaign uses this ruleset; changes apply to it"
    );
    // The player's campaign is not the creator's to see by name.
    await expect(banner).not.toContainText("Saltmere sessions");

    // Directly under the header and above the tabs: after the title in
    // the page, before the first tab, and clear of the tab row.
    await expect(
      page.getByRole("tab", { name: /^Moves \(\d+\)$/ })
    ).toBeVisible();
    const placed = await banner.evaluate((element) => {
      const title = document.querySelector("h1");
      const firstTab = document.querySelector('[role="tab"]');
      if (!title || !firstTab) {
        return false;
      }
      const bottom = element.getBoundingClientRect().bottom;
      return (
        Boolean(title.compareDocumentPosition(element) & 4) &&
        Boolean(element.compareDocumentPosition(firstTab) & 4) &&
        bottom <= firstTab.getBoundingClientRect().top
      );
    });
    expect(placed).toBe(true);
  });

  test("a creator with no campaign on the ruleset sees no notice", async ({
    page,
  }) => {
    const rulesetId = await createRuleset(`Quiet rules ${stamp}`);

    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);

    await expect(
      page.getByRole("heading", { name: `Quiet rules ${stamp}`, level: 1 })
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: /^Moves \(\d+\)$/ })
    ).toBeVisible();
    await expect(page.getByText("uses this ruleset")).toHaveCount(0);
    await expect(page.getByText("use this ruleset")).toHaveCount(0);
  });

  test("another user, even a player in the campaign, sees no notice", async ({
    page,
  }) => {
    const rulesetId = await createRuleset(`Shared rules ${stamp}`);
    const campaignId = await playBy(
      creator,
      `Shared campaign ${stamp}`,
      rulesetId
    );
    await joinCampaignAs(player, campaignId);

    await signInAs(page, config, player, `/rulesets/${rulesetId}`);

    await expect(
      page.getByRole("heading", { name: `Shared rules ${stamp}`, level: 1 })
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: /^Moves \(\d+\)$/ })
    ).toBeVisible();
    await expect(page.getByText("this ruleset; changes apply")).toHaveCount(0);
  });

  test("a creator in one campaign and not in two others sees that campaign's name and '2 other campaigns'", async ({
    page,
  }) => {
    const rulesetId = await createRuleset(`Wide rules ${stamp}`);
    await playBy(creator, `Saltmere sessions ${stamp}`, rulesetId);
    await playBy(player, `Lantern Hill ${stamp}`, rulesetId);
    await playBy(player, `Harbour nights ${stamp}`, rulesetId);

    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);

    const banner = notice(page);
    await expect(banner).toContainText(
      "3 campaigns use this ruleset; changes apply to them"
    );
    await expect(banner).toContainText(
      `Saltmere sessions ${stamp} and 2 other campaigns`
    );
    await expect(banner).not.toContainText("Lantern Hill");
    await expect(banner).not.toContainText("Harbour nights");
  });

  test("on a phone the notice wraps and the layout check passes with the page's main action in view", async ({
    page,
  }) => {
    const rulesetId = await createRuleset(`Phone rules ${stamp}`);
    await playBy(creator, `Saltmere sessions ${stamp}`, rulesetId);
    await playBy(player, `Lantern Hill ${stamp}`, rulesetId);
    await playBy(player, `Harbour nights ${stamp}`, rulesetId);

    await page.setViewportSize(PHONE);
    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);

    await expect(notice(page)).toBeVisible();
    await layoutCheck(
      page,
      page.getByRole("button", { name: "Copy", exact: true })
    );
  });
});
