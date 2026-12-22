import { type Page } from "@playwright/test";
import { test, expect } from "./test";
import {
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

/**
 * The party panel on the campaign page (ticket #345): active
 * characters' stats from the campaign's ruleset, the highest value in
 * each stat highlighted (ties included), retired characters left out.
 * It sits above the moves and oracles in a co-op campaign, and alone
 * in the sidebar of a solo campaign. Clicking a value rolls nothing.
 *
 * Nothing here may skip: setup throws without a running stack copy, so
 * a misconfigured run fails instead of passing silently.
 */

const ALDA = "E2E Alda Partyhero";
const BORIN = "E2E Borin Partyhero";
const RETIRED = "E2E Retired Partyhero";
const SOLO_HERO = "E2E Solo Partyhero";

test.describe("party panel on the campaign page", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let soloCampaignId: string;
  let aldaId: string;
  let borinId: string;
  let soloHeroId: string;
  const campaignName = `E2E Party Panel ${Date.now()}`;
  const soloCampaignName = `E2E Party Panel Solo ${Date.now()}`;

  async function insertCharacter(
    owner: E2EPerson,
    character: {
      id: string;
      campaignId: string;
      name: string;
      stats: Record<string, number>;
      isActive?: boolean;
    }
  ): Promise<void> {
    const { error } = await owner.client.from("characters").insert({
      id: character.id,
      owner_id: owner.userId,
      campaign_id: character.campaignId,
      ruleset_id: "classic",
      name: character.name,
      stats: character.stats,
      is_active: character.isActive ?? true,
    });
    if (error) {
      throw new Error(
        `e2e: could not create character ${character.name}: ${error.message}`
      );
    }
  }

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-party-gm");
    player = await createPerson(config, "e2e-party-player");
    people = [gm, player];
    // Co-op makes the founder a GM, so the moves-and-oracles sidebar
    // shows beside the panel.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);
    soloCampaignId = await createCampaignAs(gm, soloCampaignName, "solo");

    // Two active characters, one per owner (a player holds at most one
    // active character per campaign), plus the player's retired one
    // with the highest stats of all: it must neither appear nor count.
    // Ids are generated here so the inserts need no RETURNING clause
    // (the #69 pattern).
    aldaId = crypto.randomUUID();
    borinId = crypto.randomUUID();
    await insertCharacter(player, {
      id: aldaId,
      campaignId,
      name: ALDA,
      stats: { edge: 3, heart: 2, iron: 1, shadow: 2, wits: 2 },
    });
    await insertCharacter(gm, {
      id: borinId,
      campaignId,
      name: BORIN,
      stats: { edge: 2, heart: 2, iron: 2, shadow: 1, wits: 2 },
    });
    await insertCharacter(player, {
      id: crypto.randomUUID(),
      campaignId,
      name: RETIRED,
      isActive: false,
      stats: { edge: 5, heart: 5, iron: 5, shadow: 5, wits: 5 },
    });
    soloHeroId = crypto.randomUUID();
    await insertCharacter(gm, {
      id: soloHeroId,
      campaignId: soloCampaignId,
      name: SOLO_HERO,
      stats: { edge: 4, heart: 1, iron: 2, shadow: 3, wits: 1 },
    });
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
    }
    if (soloCampaignId) {
      await deleteCampaignAsAdmin(config, soloCampaignId).catch(
        () => undefined
      );
    }
    await Promise.all(
      people.map((person) =>
        deletePerson(config, person.userId).catch(() => undefined)
      )
    );
    people = [];
  });

  function panel(page: Page) {
    return page.getByTestId("party-panel");
  }

  function statCell(page: Page, characterId: string, statKey: string) {
    return panel(page).getByTestId(`party-cell-${characterId}-${statKey}`);
  }

  test("shows the two active characters, highlights the higher stat and both tied stats, leaves the retired one out, and rolls nothing on click", async ({
    page,
  }) => {
    await signInAs(page, config, gm, campaignUrl(campaignId));

    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByText(ALDA)).toBeVisible();
    await expect(panel(page).getByText(BORIN)).toBeVisible();
    await expect(panel(page).getByText(RETIRED)).toHaveCount(0);

    // The panel sits above the moves and oracles in this campaign:
    // its box ends before the Moves tab begins.
    const movesTab = page.getByRole("tab", { name: "Moves" });
    await expect(movesTab).toBeVisible();
    const panelBox = await panel(page).boundingBox(); // eslint-disable-line no-restricted-syntax -- static layout read after both elements are visible; no move re-render is pending
    const movesTabBox = await movesTab.boundingBox(); // eslint-disable-line no-restricted-syntax -- static layout read after both elements are visible; no move re-render is pending
    expect(panelBox).not.toBeNull();
    expect(movesTabBox).not.toBeNull();
    if (panelBox && movesTabBox) {
      expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(movesTabBox.y);
    }

    // Edge: Alda's 3 is the highest active value (the retired 5 does
    // not count). Heart: 2 and 2 tie, so both cells highlight.
    const aldaEdge = statCell(page, aldaId, "edge");
    await expect(aldaEdge).toHaveText("3");
    await expect(aldaEdge).toHaveAttribute("data-highest", "true");
    await expect(statCell(page, borinId, "edge")).toHaveText("2");
    await expect(statCell(page, borinId, "edge")).not.toHaveAttribute(
      "data-highest",
      "true"
    );
    await expect(statCell(page, aldaId, "heart")).toHaveAttribute(
      "data-highest",
      "true"
    );
    await expect(statCell(page, borinId, "heart")).toHaveAttribute(
      "data-highest",
      "true"
    );

    // Reading the table never rolls: the value is a plain cell, and
    // clicking it posts no roll to chat.
    expect(await aldaEdge.evaluate((cell) => cell.tagName)).toBe("TD");
    await aldaEdge.click();
    await expect(
      page.getByRole("button", { name: /^edge:/i })
    ).toHaveCount(0);
    await expect(aldaEdge).toHaveAttribute("data-highest", "true");
  });

  test("shows alone in a solo campaign's sidebar", async ({ page }) => {
    await signInAs(page, config, gm, campaignUrl(soloCampaignId));

    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByText(SOLO_HERO)).toBeVisible();
    await expect(statCell(page, soloHeroId, "edge")).toHaveText("4");
    await expect(statCell(page, soloHeroId, "edge")).toHaveAttribute(
      "data-highest",
      "true"
    );

    // Moves and oracles are hidden for solo campaigns; the panel is
    // the sidebar's only tenant.
    await expect(page.getByRole("tab", { name: "Moves" })).toHaveCount(0);
  });
});
