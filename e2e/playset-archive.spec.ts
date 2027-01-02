import { test, expect } from "./test";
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
import { shareAdventure } from "./adventureSharing";

/**
 * Deleting an adventure a campaign uses offers Archive (#833, spec
 * #708 story 18): the creator presses Delete in the More actions menu,
 * reads the explanation instead of a deletion, presses Archive, and
 * the adventure leaves the Adventures list, comes back with Show
 * archived wearing its Archived chip, and Unarchive restores it --
 * Start campaign disabled with its line while archived, a link again
 * once unarchived. The explanation is checked at 390x844 too: full
 * screen, its actions at least 44 px, and the list does not scroll
 * sideways, with Show archived still on screen.
 *
 * One campaign uses the adventure here, started by a second GM
 * through the same database function the New campaign steps call
 * (#746): the browser steps themselves are covered by
 * playset-start-images.spec.ts, which also asserts this Delete offer
 * (#833), so this spec seeds quickly -- the browser suite runs at the
 * e2e job's 30-minute ceiling, and a second wizard run per test is
 * what pushed it over.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();

const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };

function failOn(what: string, message: string | undefined) {
  if (message) {
    throw new Error(`e2e: could not insert ${what}: ${message}`);
  }
}

interface SeededAdventure {
  playsetId: string;
  playsetName: string;
  campaignId: string;
  worldId: string;
}

test.describe("deleting an adventure a campaign uses offers Archive (#833)", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let secondGm: E2EPerson;
  let seed: SeededAdventure;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-archive-creator");
    secondGm = await createPerson(config, "e2e-archive-gm");

    const playsetName = `E2E Archive Adventure ${stamp}`;
    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("the adventure", playset.error?.message);
    const playsetId = playset.data!.id as string;
    await shareAdventure(config, playsetId);

    // One place, so the adventure is not empty: an empty adventure's
    // Start campaign is the disabled outlined button (#748), and this
    // spec tells the archived one apart by its own line.
    const location = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: `E2E Archive Harbour ${stamp}`,
        shared_with_players: true,
      })
      .select("id")
      .single();
    failOn("the place", location.error?.message);

    // A campaign uses the adventure: the second GM starts one from the
    // shared adventure, and the world it creates names the adventure,
    // which is what the creator-only count reads (#811, #830).
    const started = await secondGm.client.rpc("start_campaign_from_playset", {
      pid: playsetId,
      cname: `E2E Archive Campaign ${stamp}`,
      ctype: "guided",
    });
    if (started.error || !started.data) {
      throw new Error(
        `e2e: could not start the campaign: ${
          started.error?.message ?? "no row"
        }`
      );
    }
    const startedRow = (
      Array.isArray(started.data) ? started.data[0] : started.data
    ) as { campaign_id: string; world_id: string };

    seed = {
      playsetId,
      playsetName,
      campaignId: startedRow.campaign_id,
      worldId: startedRow.world_id,
    };
  });

  test.afterAll(async () => {
    if (config) {
      if (seed?.campaignId) {
        await deleteCampaignAsAdmin(config, seed.campaignId).catch(() => {});
      }
      if (seed?.worldId) {
        await adminClient(config)
          .from("worlds")
          .delete()
          .eq("id", seed.worldId);
      }
      if (seed?.playsetId) {
        await adminClient(config)
          .from("playsets")
          .delete()
          .eq("id", seed.playsetId);
      }
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (secondGm) {
      await deletePerson(config, secondGm.userId).catch(() => {});
    }
  });

  async function archivedAtOf(): Promise<string | null> {
    const { data } = await adminClient(config)
      .from("playsets")
      .select("archived_at")
      .eq("id", seed.playsetId)
      .maybeSingle();
    return (data?.archived_at as string | null) ?? null;
  }

  test("Delete offers Archive, Archive hides the adventure until Show archived, and Unarchive restores it", async ({
    page,
  }) => {
    // The creator presses Delete: the explanation offers Archive
    // instead, and nothing is deleted.
    // The Adventures list also shows the adventures other GMs share, and
    // specs run in parallel on one stack copy (#1380), so it is never
    // empty by itself. The list read still goes to the real server, with
    // its archived filter and its row rules; only the rows of other people
    // are dropped from the answer, which is what the creator sees when
    // nobody else has shared an adventure.
    await page.route(
      (url) => url.pathname.endsWith("/rest/v1/playsets"),
      async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        const body: unknown = await response.json().catch(() => null);
        if (!Array.isArray(body)) return route.fulfill({ response });
        return route.fulfill({
          response,
          json: body.filter(
            (row: { creator?: string }) => row.creator === creator.userId
          ),
        });
      }
    );
    await signInAs(page, config, creator, `/adventures/${seed.playsetId}`);
    await expect(
      page.getByRole("heading", { name: seed.playsetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "1 campaign uses this adventure, so it can't be deleted. Archive it instead: it leaves your list and keeps working in those campaigns."
      )
    ).toBeVisible();

    // At phone width the same explanation is full screen with actions
    // at least 44 px (#833).
    await page.setViewportSize(PHONE);
    await expect
      .poll(() => dialog.evaluate((el) => el.getBoundingClientRect().width))
      .toBeGreaterThanOrEqual(389);
    for (const name of ["Archive", "Cancel"]) {
      const action = dialog.getByRole("button", { name, exact: true });
      await expect
        .poll(() => action.evaluate((el) => el.getBoundingClientRect().height))
        .toBeGreaterThanOrEqual(44);
    }
    await page.setViewportSize(DESKTOP);
    await dialog.getByRole("button", { name: "Archive", exact: true }).click();

    // Archived: the chip by the title, Start campaign disabled with its
    // line, and the archived time landed.
    await expect(page.getByText("Archived", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Unarchive this adventure to start a campaign from it.")
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start campaign" })
    ).toBeDisabled();
    await expect
      .poll(archivedAtOf, { timeout: 15000 })
      .not.toBeNull();

    // The Adventures list filters it out in its query parameters, so a
    // fresh visit shows the empty list: this is the creator's only
    // adventure (the answer carries the creator's rows only, see above).
    await page.goto("/adventures");
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(
        "Your first adventure will hold the people, places, lore and tables a campaign starts from."
      )
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: seed.playsetName })
    ).toHaveCount(0);

    // Show archived sits at the top right of the list on desktop.
    const showArchived = page.getByRole("checkbox", {
      name: "Show archived",
    });
    await expect(showArchived).toBeVisible();
    const showArchivedLabel = page.getByText("Show archived");
    await expect
      .poll(() =>
        showArchivedLabel.evaluate((el) => el.getBoundingClientRect().left)
      )
      .toBeGreaterThan(DESKTOP.width / 2);

    // With Show archived on, the adventure is back, wearing its chip.
    await showArchived.click();
    const rowLink = page.getByRole("link", { name: seed.playsetName });
    await expect(rowLink).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: seed.playsetName })
        .getByText("Archived", { exact: true })
    ).toBeVisible();

    // Unarchive from the adventure page restores it for good.
    await rowLink.click();
    await expect(
      page.getByRole("heading", { name: seed.playsetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Unarchive" }).click();

    await expect(page.getByText("Archived", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Start campaign" })
    ).toBeVisible();
    await expect
      .poll(archivedAtOf, { timeout: 15000 })
      .toBeNull();

    // On a phone the list keeps Show archived on screen and nothing
    // runs wider than the screen (#833).
    await page.setViewportSize(PHONE);
    await page.goto("/adventures");
    await expect(showArchived).toBeVisible();
    await expect(
      page.getByRole("link", { name: seed.playsetName })
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(PHONE.width);
  });
});
