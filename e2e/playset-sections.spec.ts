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

/**
 * One adventure's sections (#760, spec #707): on desktop a sticky
 * section list beside every section panel -- choosing NPCs scrolls
 * to its panel, marks the entry, and puts `section=npcs` in the
 * address, and a reload keeps it. At 390x844 the page opens on a hub
 * of tiles; a tile opens its section as its own view with a back
 * arrow, and the back arrow returns to the hub. The introduction
 * shows one heading and no visible editor label, the plot step
 * arrows share one left edge, and the layout check passes on the
 * hub and on each section view.
 *
 * The adventure is seeded with NPCs (one hidden, one shared) and
 * plot steps, so the empty-adventure panel a later ticket adds never
 * shows.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const adventureName = `E2E Sections Coast ${stamp}`;
const hiddenNpcName = `E2E Hidden Keeper ${stamp}`;
const sharedNpcName = `E2E Shared Keeper ${stamp}`;
const firstStepTitle = `E2E The tide floods ${stamp}`;
const secondStepTitle = `E2E The lights go out ${stamp}`;

test.describe("the adventure page's sections", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let adventureId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-sections-creator");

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
        description: `E2E sections description ${stamp}`,
        introduction: `E2E introduction ${stamp}`,
      })
      .select("id")
      .single();
    failOn("adventure", adventure.error?.message);
    adventureId = adventure.data!.id;

    for (const [name, shared] of [
      [hiddenNpcName, false],
      [sharedNpcName, true],
    ] as const) {
      const npc = await creator.client.from("playset_npcs").insert({
        playset_id: adventureId,
        name,
        shared_with_players: shared,
        image_filenames: [],
      });
      failOn("NPC", npc.error?.message);
    }

    for (const [index, title] of [
      [0, firstStepTitle],
      [1, secondStepTitle],
    ] as const) {
      const step = await creator.client.from("playset_plot_steps").insert({
        playset_id: adventureId,
        title,
        summary: `E2E summary ${index} ${stamp}`,
        sort_order: index,
      });
      failOn("plot step", step.error?.message);
    }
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
  });

  test("on desktop the section list marks NPCs, scrolls to it, puts section=npcs in the address, and a reload keeps it", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    const sectionList = page.getByRole("navigation", {
      name: "Adventure sections",
    });
    await expect(sectionList).toBeVisible();
    // Counts arrive as each section's list loads; poll until every
    // entry carries its count.
    await expect
      .poll(async () =>
        sectionList
          .getByRole("button")
          .evaluateAll((buttons) =>
            buttons.map((b) => b.textContent?.trim().replace(/\s+/g, " "))
          )
      )
      .toEqual([
        "Story 2",
        "Threats",
        "NPCs 2",
        "Locations 0",
        "Lore 0",
        "Random tables 0",
        "Handouts",
        "Pictures 0",
        "Source books",
        "Rules and filters",
      ]);

    const npcsHeading = page.getByRole("heading", {
      name: "NPCs",
      exact: true,
    });
    await expect(npcsHeading).toBeVisible();
    // Before choosing, the page sits unscrolled and the NPCs panel
    // starts well down it; choosing must scroll it to the top area.
    const topBefore = await npcsHeading.evaluate((el) =>
      el.getBoundingClientRect().top
    );
    expect(topBefore).toBeGreaterThan(400);

    await sectionList.getByRole("button", { name: /^NPCs/ }).click();

    await expect
      .poll(() => new URL(page.url()).searchParams.get("section"))
      .toBe("npcs");
    await expect(
      sectionList.getByRole("button", { name: /^NPCs/ })
    ).toHaveAttribute("aria-current", "true");
    // The app scrolls its content area, not the window, so the
    // scroll is proved by the heading's movement (and, below, by
    // its resting place at the top), never by window.scrollY.
    await expect
      .poll(async () =>
        npcsHeading.evaluate((el) => el.getBoundingClientRect().top)
      )
      .toBeLessThan(topBefore);
    await expect
      .poll(async () => {
        const top = await npcsHeading.evaluate((el) =>
          el.getBoundingClientRect().top
        );
        return top >= 0 && top < 250;
      })
      .toBe(true);

    await page.reload();

    await expect
      .poll(() => new URL(page.url()).searchParams.get("section"))
      .toBe("npcs");
    await expect(
      page
        .getByRole("navigation", { name: "Adventure sections" })
        .getByRole("button", { name: /^NPCs/ })
    ).toHaveAttribute("aria-current", "true");
    await expect
      .poll(async () => {
        const top = await npcsHeading.evaluate((el) =>
          el.getBoundingClientRect().top
        );
        return top >= 0 && top < 350;
      })
      .toBe(true);

    // Scrolling to the Lore panel marks Lore's entry, without the
    // address implying a choice was made there.
    await page.getByRole("heading", { name: "Lore", exact: true }).evaluate(
      (el) => el.scrollIntoView({ block: "start" })
    );
    await expect(
      page
        .getByRole("navigation", { name: "Adventure sections" })
        .getByRole("button", { name: /^Lore/ })
    ).toHaveAttribute("aria-current", "true");
  });

  test("the introduction has one heading and no visible editor label, and the plot step arrows share one left edge", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    await expect(
      page.getByRole("heading", { name: "Introduction", exact: true })
    ).toHaveCount(1);
    await expect(
      page.getByRole("textbox", { name: "Introduction" })
    ).toBeVisible();
    // The editor's visible label is gone: no visible span carries
    // the word "Introduction" on its own (the heading is an h2, not
    // a span; the hidden label keeps its layout box, invisible).
    await expect(
      page.locator("span", { hasText: /^Introduction$/ }).filter({
        visible: true,
      })
    ).toHaveCount(0);

    const moveButtons = page.getByRole("button", {
      name: /^Move .+ (up|down)$/,
    });
    await expect(moveButtons).toHaveCount(4);
    const leftEdges = await moveButtons.evaluateAll((buttons) =>
      buttons.map((b) => b.getBoundingClientRect().left)
    );
    expect(Math.max(...leftEdges) - Math.min(...leftEdges)).toBeLessThanOrEqual(
      1
    );
  });

  test("hidden and shared NPC rows show their sharing status chips", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    await expect(page.getByText(hiddenNpcName)).toBeVisible();
    await expect(page.getByText("Hidden from players").first()).toBeVisible();
    await expect(page.getByText(sharedNpcName)).toBeVisible();
    await expect(
      page.getByText("Players can see this").first()
    ).toBeVisible();
  });

  test("at 390x844 the hub opens, a tile opens its section view, the back arrow returns, and the layout check passes on the hub and each section view", async ({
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
      .toEqual([
        "Story 2",
        "Threats",
        "NPCs 2",
        "Locations 0",
        "Lore 0",
        "Random tables 0",
        "Handouts",
        "Pictures 0",
        "Source books",
        "Rules and filters",
      ]);

    const startCampaign = page.getByRole("link", {
      name: "Start campaign",
    });
    await expect(startCampaign).toBeVisible();
    await layoutCheck(page, startCampaign);

    const backButton = page.getByRole("button", { name: "Back to sections" });
    const sections = [
      { tile: /^Story/, title: "Story", content: firstStepTitle },
      { tile: /^NPCs/, title: "NPCs", content: hiddenNpcName },
      { tile: /^Locations/, title: "Locations", content: "No locations yet." },
      { tile: /^Lore/, title: "Lore", content: "No lore yet." },
      {
        tile: /^Random tables/,
        title: "Random tables",
        content: "No random tables yet.",
      },
      {
        tile: /^Rules and filters/,
        title: "Rules and filters",
        content: "Content filters",
      },
    ];

    for (const section of sections) {
      await hub.getByRole("button", { name: section.tile }).click();

      await expect(backButton).toBeVisible();
      await expect(
        backButton.locator("xpath=following-sibling::*")
      ).toBeVisible();
      await expect(backButton.locator("xpath=following-sibling::*")).toHaveText(
        section.title
      );
      await expect(page.getByText(section.content).first()).toBeVisible();
      await expect(layoutCheck(page, backButton)).resolves.toBeUndefined();

      await backButton.click();
      await expect(hub).toBeVisible();
    }

    // A shared link naming a section opens that section's view on a
    // phone, with no tap on the hub first.
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=lore`
    );
    await expect(backButton).toBeVisible();
    await expect(page.getByText("No lore yet.")).toBeVisible();
  });

  test("at 1440x900 the layout check passes without the touch-size part", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    const startCampaign = page.getByRole("link", {
      name: "Start campaign",
    });
    await expect(startCampaign).toBeVisible();
    await layoutCheck(page, startCampaign, { touchSize: false });
  });
});
