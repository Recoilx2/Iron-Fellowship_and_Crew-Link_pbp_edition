import type { Page } from "@playwright/test";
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

/**
 * The World page's Story tab (#851, spec #708): a campaign's story as
 * scenes. One world's plot steps run through the conversion's
 * service-role wrapper (#821), so they read as the "Story" chapter's
 * scenes in story order, the step that was done as a done scene with
 * no outcome, and an old ?tab=plot-steps address opens Story. The GM
 * then puts two scenes in play: both stand under In play, a co-GM's
 * already-open page shows them without a reload, and a reload keeps
 * them. A player in the linked campaign sees no Story tab and no
 * scene, and the database returns none to them. At 390x844 the cards
 * stack at full width with every control at least 44 px.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const PHONE = { width: 390, height: 844 };

test.describe("world story", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const campaignName = `E2E World Story ${Date.now()}`;
  const worldName = "E2E Story world";
  const firstTitle = `E2E the bell tolls ${Date.now()}`;
  const secondTitle = `E2E the harbor burns ${Date.now()}`;
  const thirdTitle = `E2E the fleet sails ${Date.now()}`;
  let gm: E2EPerson;
  let campaignGM: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-world-story-gm");
    campaignGM = await createPerson(config, "e2e-world-story-campaign-gm");
    player = await createPerson(config, "e2e-world-story-player");
    people = [gm, campaignGM, player];
    // Co-op: its founder is a campaign GM. The owner GM owns the world;
    // the campaign GM never does, so their Story tab can only come from
    // the linked campaign's GM roster.
    campaignId = await createCampaignAs(campaignGM, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: worldName,
      owner_ids: [gm.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    const { error: linkError } = await campaignGM.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }

    // Plot steps inserted out of story order, the first story step
    // already done: the conversion keeps the steps' order and turns a
    // done step into a done scene with no outcome (#821). Every row
    // carries every column: PostgREST unions the keys across a
    // multi-row insert, so a key missing on one row arrives as an
    // explicit NULL, not the column default.
    const { error: stepsError } = await gm.client
      .from("world_plot_steps")
      .insert([
        {
          world_id: worldId,
          title: thirdTitle,
          summary: "The fleet sails at dusk.",
          details: "Only the GM knows the tide will turn.",
          sort_order: 30,
          done: false,
        },
        {
          world_id: worldId,
          title: firstTitle,
          summary: "",
          details: "",
          sort_order: 10,
          done: true,
        },
        {
          world_id: worldId,
          title: secondTitle,
          summary: "",
          details: "",
          sort_order: 20,
          done: false,
        },
      ]);
    if (stepsError) {
      throw new Error(
        `e2e: could not insert plot steps: ${stepsError.message}`
      );
    }

    // The conversion's test wrapper (#821) is the service role's, so the
    // seeded steps become this world's "Story" chapter and its scenes
    // here, before anyone opens the page.
    const converted = await adminClient(config).rpc(
      "convert_plot_steps_to_scenes_for_tests"
    );
    if (converted.error) {
      throw new Error(
        `e2e: could not convert the plot steps: ${converted.error.message}`
      );
    }
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
    }
    if (worldId) {
      try {
        await gm.client.from("worlds").delete().eq("id", worldId);
      } catch {
        // Cleanup only.
      }
    }
    await Promise.all(
      people.map((person) =>
        deletePerson(config, person.userId).catch(() => undefined)
      )
    );
    people = [];
  });

  function storyChapter(page: Page) {
    return page.getByRole("region", { name: "Chapter 1: Story" });
  }

  function inPlayGroup(page: Page) {
    return page.getByRole("region", { name: "In play" });
  }

  test("the converted plot steps read as the Story chapter's scenes, and an old plot-steps address opens Story", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/worlds/${worldId}`);

    // The GM-only tab is named Story, and the plot steps tab is gone.
    await expect(
      page.getByRole("tab", { name: "World Details" })
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Plot steps", exact: true })
    ).toHaveCount(0);
    const storyTab = page.getByRole("tab", { name: "Story", exact: true });
    await expect(storyTab).toBeVisible();
    await storyTab.click();

    const chapter = storyChapter(page);
    await expect(chapter).toBeVisible({ timeout: 30000 });
    await expect(
      chapter.getByRole("heading", { name: "Story", exact: true })
    ).toBeVisible();

    // The three converted scenes stand in story order, whatever order
    // their rows went in.
    const sceneHeadings = chapter.getByRole("heading", { level: 4 });
    await expect(sceneHeadings).toHaveText([firstTitle, secondTitle, thirdTitle]);
    const tops = await sceneHeadings.evaluateAll((headings) =>
      headings.map((heading) => heading.getBoundingClientRect().top)
    );
    expect(tops[0]).toBeLessThan(tops[1]);
    expect(tops[1]).toBeLessThan(tops[2]);

    // The step that was done is a done scene, with no outcome: done
    // never said how it went.
    await expect(chapter.getByText("Done", { exact: true })).toHaveCount(1);
    await expect(chapter.getByText("Upcoming", { exact: true })).toHaveCount(2);
    await expect(
      chapter.getByText(/^(Win|Lose|Skip)$/)
    ).toHaveCount(0);

    // An old plot-steps address opens Story.
    await page.goto(`/worlds/${worldId}?tab=plot-steps`);
    await expect(storyChapter(page)).toBeVisible({ timeout: 30000 });
    await expect
      .poll(() => new URL(page.url()).searchParams.get("tab"), {
        timeout: 30000,
      })
      .toBe("story");
  });

  test("the GM puts two scenes in play: a co-GM sees both without a reload, and a reload keeps them", async ({
    browser,
    page,
  }) => {
    const coGmContext = await browser.newContext();
    try {
      // The co-GM's page is open on the story before anything is put in
      // play, so a later scene's arrival can only come from the live
      // store, never from opening the page.
      const coGmPage = await coGmContext.newPage();
      await signInAs(
        coGmPage,
        config,
        campaignGM,
        `/worlds/${worldId}?tab=story`
      );
      await expect(storyChapter(coGmPage)).toBeVisible({ timeout: 30000 });

      // The world's GM puts two scenes in play -- a split party.
      await signInAs(page, config, gm, `/worlds/${worldId}?tab=story`);
      const chapter = storyChapter(page);
      await expect(chapter).toBeVisible({ timeout: 30000 });
      await chapter
        .getByRole("button", { name: `Put ${firstTitle} in play` })
        .click();
      await chapter
        .getByRole("button", { name: `Put ${secondTitle} in play` })
        .click();

      // Both stand under In play.
      await expect(
        inPlayGroup(page).getByRole("heading", { name: firstTitle })
      ).toBeVisible({ timeout: 30000 });
      await expect(
        inPlayGroup(page).getByRole("heading", { name: secondTitle })
      ).toBeVisible({ timeout: 30000 });

      // The co-GM's page shows them too, without a reload, and the
      // third scene stays out of the group.
      await expect(
        inPlayGroup(coGmPage).getByRole("heading", { name: firstTitle })
      ).toBeVisible({ timeout: 30000 });
      await expect(
        inPlayGroup(coGmPage).getByRole("heading", { name: secondTitle })
      ).toBeVisible({ timeout: 30000 });
      await expect(
        inPlayGroup(coGmPage).getByRole("heading", { name: thirdTitle })
      ).toHaveCount(0);

      // The saved rows say so, both of them: nothing fences a second
      // scene in play.
      const { data, error } = await gm.client
        .from("world_scenes")
        .select("title,status")
        .eq("world_id", worldId);
      expect(error).toBeNull();
      const byTitle = new Map(
        ((data ?? []) as Array<{ title: string; status: string }>).map(
          (row) => [row.title, row.status]
        )
      );
      expect(byTitle.get(firstTitle)).toBe("in_play");
      expect(byTitle.get(secondTitle)).toBe("in_play");
      expect(byTitle.get(thirdTitle)).toBe("upcoming");

      // Both survive a reload, still under In play.
      await page.reload();
      await expect(
        inPlayGroup(page).getByRole("heading", { name: firstTitle })
      ).toBeVisible({ timeout: 30000 });
      await expect(
        inPlayGroup(page).getByRole("heading", { name: secondTitle })
      ).toBeVisible({ timeout: 30000 });
      await expect(
        page.getByRole("heading", { name: thirdTitle })
      ).toBeVisible();
    } finally {
      await coGmContext.close().catch(() => undefined);
    }
  });

  test("a player sees no Story tab and no scene, and the database returns none to them", async ({
    page,
  }) => {
    await signInAs(page, config, player, `/worlds/${worldId}`);
    await expect(
      page.getByRole("tab", { name: "World Details" })
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Story", exact: true })
    ).toHaveCount(0);
    for (const title of [firstTitle, secondTitle, thirdTitle]) {
      await expect(page.getByText(title)).toHaveCount(0);
    }

    // A player's plot-steps address falls back to World Details, and a
    // player's story address does too.
    for (const address of ["story", "plot-steps"]) {
      await page.goto(`/worlds/${worldId}?tab=${address}`);
      await expect(
        page.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      await expect
        .poll(() => new URL(page.url()).searchParams.get("tab"), {
          timeout: 30000,
        })
        .toBe("details");
      await expect(page.getByText(firstTitle)).toHaveCount(0);
    }

    const { data, error } = await player.client
      .from("world_scenes")
      .select("id")
      .eq("world_id", worldId);
    expect(error).toBeNull();
    expect(data ?? []).toEqual([]);
  });

  test("at 390x844 the cards stack at full width with every control at least 44 px", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=story`);

    const chapter = storyChapter(page);
    await expect(chapter).toBeVisible({ timeout: 30000 });
    await expect(
      chapter.getByRole("heading", { name: firstTitle, exact: true })
    ).toBeVisible();
    // The in-play group's card is there to measure too.
    await expect(
      inPlayGroup(page).getByRole("heading", { name: firstTitle })
    ).toBeVisible();

    // Nothing is wider than the screen.
    const wider = await page.evaluate(
      () =>
        Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth
        ) > document.documentElement.clientWidth
    );
    expect(wider, "nothing wider than the 390px screen").toBe(false);

    // The chapter panel and each in-play card fill the screen's width,
    // one under the other, rather than sitting side by side.
    const panels = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          'section[aria-label="In play"], section[aria-label^="Chapter "]'
        )
      ).map((panel) => {
        const rect = panel.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top };
      })
    );
    expect(panels.length).toBeGreaterThan(1);
    for (const panel of panels) {
      expect(panel.left).toBeGreaterThanOrEqual(0);
      expect(panel.right).toBeLessThanOrEqual(PHONE.width);
      expect(panel.right - panel.left).toBeGreaterThan(PHONE.width / 2);
    }

    // Every control inside the story is at least 44 px each way.
    const small = await page.evaluate(() => {
      const controls = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[aria-label="In play"] button, [aria-label^="Chapter "] button'
        )
      ).filter((control) => {
        const rect = control.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      return controls
        .map((control) => {
          const rect = control.getBoundingClientRect();
          return {
            label: control.getAttribute("aria-label") ?? control.textContent,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        })
        .filter((control) => control.width < 44 || control.height < 44);
    });
    expect(small, "controls under 44 px").toEqual([]);
  });
});
