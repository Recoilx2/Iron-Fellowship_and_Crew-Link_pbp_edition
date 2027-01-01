import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";
import { shareAdventure } from "./adventureSharing";

/**
 * An adventure's new sections (#802, spec #708): Threats, Handouts,
 * Pictures and Source books join Story, NPCs, Locations, Lore,
 * Random tables and Rules and filters, in that order, for the
 * adventure's creator only. Threats (#840) and Source books (#848)
 * report their counts; Handouts and Pictures are still to be filled,
 * so their entries carry no number. On desktop
 * choosing Pictures scrolls to its panel and puts
 * `section=pictures` in the address, and a reload keeps it. At
 * 390x844 the hub shows ten tiles; the Source books tile opens its
 * view with a back arrow, and the back arrow returns to the hub.
 * Another signed-in user sees no new section.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const adventureName = `E2E New Sections Coast ${stamp}`;

// The ten entries once every loaded section has reported its count:
// the seeded adventure's Story (one chapter with one scene) and NPCs
// (one NPC) report 2 and 1, Threats, Locations, Lore, Random tables
// and Source books (the adventure has no book) report 0, so each
// carries its number; Handouts and Pictures are still to be filled and
// report none, so they carry no number.
const ENTRY_TITLES = [
  "Story 2",
  "Threats 0",
  "NPCs 1",
  "Locations 0",
  "Lore 0",
  "Random tables 0",
  "Handouts",
  "Pictures",
  "Source books 0",
  "Rules and filters",
];

test.describe("the adventure page's new sections", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let adventureId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-new-sections-creator");
    otherPerson = await createPerson(
      config,
      "e2e-playset-new-sections-other"
    );

    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };

    const adventure = await creator.client
      .from("playsets")
      .insert({
        name: adventureName,
        creator: creator.userId,
        description: `E2E new sections description ${stamp}`,
        introduction: `E2E new sections introduction ${stamp}`,
      })
      .select("id")
      .single();
    failOn("adventure", adventure.error?.message);
    adventureId = adventure.data!.id;
    // A new adventure is private to its creator (#828); shared, the
    // other signed-in user can open it and see no new section.
    await shareAdventure(config, adventureId);

    const npc = await creator.client.from("playset_npcs").insert({
      playset_id: adventureId,
      name: `E2E New Sections Keeper ${stamp}`,
      shared_with_players: false,
      image_filenames: [],
    });
    failOn("NPC", npc.error?.message);

    // The Story section reads chapters of scenes (#838): one chapter
    // holding one scene, which reports as two story items.
    const chapter = await creator.client
      .from("playset_chapters")
      .insert({
        playset_id: adventureId,
        title: `E2E New Sections chapter ${stamp}`,
        sort_order: 0,
      })
      .select("id")
      .single();
    failOn("chapter", chapter.error?.message);
    const scene = await creator.client.from("playset_scenes").insert({
      playset_id: adventureId,
      chapter_id: chapter.data!.id,
      title: `E2E New Sections scene ${stamp}`,
      sort_order: 0,
    });
    failOn("scene", scene.error?.message);
  });

  test.afterAll(async () => {
    if (config && adventureId) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", adventureId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("on desktop choosing Pictures puts section=pictures in the address, shows its empty state, and a reload keeps it", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    const sectionList = page.getByRole("navigation", {
      name: "Adventure sections",
    });
    await expect(sectionList).toBeVisible();
    // Counts arrive as each section's list loads; poll until every
    // entry that reports a count carries it.
    await expect
      .poll(async () =>
        sectionList
          .getByRole("button")
          .evaluateAll((buttons) =>
            buttons.map((b) => b.textContent?.trim().replace(/\s+/g, " "))
          )
      )
      .toEqual(ENTRY_TITLES);

    const picturesHeading = page.getByRole("heading", {
      name: "Pictures",
      exact: true,
    });
    await expect(picturesHeading).toBeVisible();
    await expect(page.getByText("No pictures yet.", { exact: true })).toBeVisible();
    const topBefore = await picturesHeading.evaluate((el) =>
      el.getBoundingClientRect().top
    );
    expect(topBefore).toBeGreaterThan(400);

    await sectionList.getByRole("button", { name: /^Pictures/ }).click();

    await expect
      .poll(() => new URL(page.url()).searchParams.get("section"))
      .toBe("pictures");
    await expect(
      sectionList.getByRole("button", { name: /^Pictures/ })
    ).toHaveAttribute("aria-current", "true");
    await expect
      .poll(async () =>
        picturesHeading.evaluate((el) => el.getBoundingClientRect().top)
      )
      .toBeLessThan(topBefore);
    await expect
      .poll(async () => {
        const top = await picturesHeading.evaluate((el) =>
          el.getBoundingClientRect().top
        );
        return top >= 0 && top < 250;
      })
      .toBe(true);

    await page.reload();

    await expect
      .poll(() => new URL(page.url()).searchParams.get("section"))
      .toBe("pictures");
    await expect(
      page
        .getByRole("navigation", { name: "Adventure sections" })
        .getByRole("button", { name: /^Pictures/ })
    ).toHaveAttribute("aria-current", "true");
    await expect(
      page.getByText("No pictures yet.", { exact: true })
    ).toBeVisible();
    await expect
      .poll(async () => {
        const top = await picturesHeading.evaluate((el) =>
          el.getBoundingClientRect().top
        );
        return top >= 0 && top < 350;
      })
      .toBe(true);
  });

  test("at 390x844 the hub shows ten tiles, the Source books tile opens its view, the back arrow returns, and the layout check passes on the hub", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    const hub = page.getByRole("navigation", {
      name: "Adventure section hub",
    });
    await expect(hub).toBeVisible();
    await expect
      .poll(async () =>
        hub
          .getByRole("button")
          .evaluateAll((buttons) =>
            buttons.map((b) => b.textContent?.trim().replace(/\s+/g, " "))
          )
      )
      .toEqual(ENTRY_TITLES);

    const startCampaign = page.getByRole("link", { name: "Start campaign" });
    await expect(startCampaign).toBeVisible();
    await layoutCheck(page, startCampaign);

    await hub.getByRole("button", { name: /^Source books/ }).click();

    const backButton = page.getByRole("button", { name: "Back to sections" });
    await expect(backButton).toBeVisible();
    await expect(backButton.locator("xpath=following-sibling::*")).toHaveText(
      "Source books"
    );
    await expect(
      page.getByText("No source books yet.", { exact: true })
    ).toBeVisible();
    await expect(layoutCheck(page, backButton)).resolves.toBeUndefined();

    await backButton.click();
    await expect(hub).toBeVisible();
  });

  test("another signed-in user sees no new section", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, otherPerson, `/adventures/${adventureId}`);

    await expect(
      page.getByRole("heading", { name: adventureName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Introduction", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Adventure sections" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Adventure section hub" })
    ).toHaveCount(0);
    for (const heading of ["Threats", "Handouts", "Pictures", "Source books"]) {
      await expect(
        page.getByRole("heading", { name: heading, exact: true })
      ).toHaveCount(0);
    }
    for (const emptyText of [
      "No threats yet.",
      "No handouts yet.",
      "No pictures yet.",
      "No source books yet.",
    ]) {
      await expect(page.getByText(emptyText, { exact: true })).toHaveCount(0);
    }
  });
});
