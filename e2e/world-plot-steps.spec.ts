import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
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
 * A world's plot steps (ticket #370): steps inserted through the API
 * show in order on the GM's Plot steps tab, the GM ticks one done
 * (and moves it) and the change is still there after a reload. A
 * player in the linked campaign sees no Plot steps tab and the
 * database returns no rows to them.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("world plot steps", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const campaignName = `E2E World Plot Steps ${Date.now()}`;
  const worldName = "E2E Plot steps world";
  const firstTitle = `E2E step one ${Date.now()} the bell tolls`;
  const secondTitle = `E2E step two ${Date.now()} the harbor burns`;
  const thirdTitle = `E2E step three ${Date.now()} the fleet sails`;
  let stepIds: string[] = [];
  let gm: E2EPerson;
  let campaignGM: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-plot-steps-gm");
    campaignGM = await createPerson(config, "e2e-plot-steps-campaign-gm");
    player = await createPerson(config, "e2e-plot-steps-player");
    people = [gm, campaignGM, player];
    // Co-op: its founder is a campaign GM. The owner GM owns the
    // world; the campaign GM never does, so their Plot steps tab can
    // only come from the linked campaign's GM roster.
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

    // Steps inserted out of order: the page must order by sort_order,
    // not by insertion. Every row carries every column: PostgREST
    // unions the keys across a multi-row insert, so a key missing on
    // one row arrives as an explicit NULL, not the column default.
    const { data: steps, error: stepsError } = await gm.client
      .from("world_plot_steps")
      .insert([
        {
          world_id: worldId,
          title: thirdTitle,
          summary: "The fleet sails at dusk.",
          details: "Only the GM knows the tide will turn.",
          sort_order: 30,
        },
        {
          world_id: worldId,
          title: firstTitle,
          summary: "",
          details: "",
          sort_order: 10,
        },
        {
          world_id: worldId,
          title: secondTitle,
          summary: "",
          details: "",
          sort_order: 20,
        },
      ])
      .select("id, title, sort_order");
    if (stepsError || !steps) {
      throw new Error(
        `e2e: could not insert plot steps: ${stepsError?.message}`
      );
    }
    const byTitle = new Map(
      (steps as Array<{ id: string; title: string }>).map((row) => [
        row.title,
        row.id,
      ])
    );
    stepIds = [firstTitle, secondTitle, thirdTitle].map((title) =>
      byTitle.get(title) as string
    );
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

  async function openPlotStepsTab(page: Page) {
    const tab = page.getByRole("tab", { name: "Plot steps", exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(page.getByText(firstTitle)).toBeVisible();
  }

  async function visibleStepTitles(page: Page): Promise<string[]> {
    const texts = await page
      .getByRole("listitem")
      .allTextContents()
      .catch(() => []);
    const ordered: string[] = [];
    for (const text of texts) {
      for (const title of [firstTitle, secondTitle, thirdTitle]) {
        if (text.includes(title)) ordered.push(title);
      }
    }
    return ordered;
  }

  async function savedSteps(): Promise<
    Array<{ id: string; sort_order: number; done: boolean }>
  > {
    const { data, error } = await gm.client
      .from("world_plot_steps")
      .select("id, sort_order, done")
      .eq("world_id", worldId)
      .order("sort_order", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []) as Array<{
      id: string;
      sort_order: number;
      done: boolean;
    }>;
  }

  test("the GM sees steps in order, ticks one done and reorders; a player sees no tab", async ({
    browser,
    page,
  }) => {
    const playerContext = await browser.newContext();
    try {
      // The GM opens the world's Plot steps tab.
      await signInAs(page, config, gm, `/worlds/${worldId}`);
      await expect(
        page.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      await openPlotStepsTab(page);
      await expect
        .poll(() => visibleStepTitles(page), { timeout: 30000 })
        .toEqual([firstTitle, secondTitle, thirdTitle]);
      await expect(
        page.getByText("Only the GM knows the tide will turn.")
      ).toBeVisible();

      // Tick the first step done and move it down one place.
      await page
        .getByRole("checkbox", { name: new RegExp(firstTitle) })
        .click();
      await expect
        .poll(
          async () =>
            (await savedSteps()).find((row) => row.id === stepIds[0])?.done,
          { timeout: 30000 }
        )
        .toBe(true);
      await page
        .getByRole("button", { name: `Move ${firstTitle} down` })
        .click();
      await expect
        .poll(
          async () => (await savedSteps()).map((row) => row.id),
          { timeout: 30000 }
        )
        .toEqual([stepIds[1], stepIds[0], stepIds[2]]);

      // Both survive a reload.
      await page.reload();
      await openPlotStepsTab(page);
      await expect
        .poll(() => visibleStepTitles(page), { timeout: 30000 })
        .toEqual([secondTitle, firstTitle, thirdTitle]);
      await expect(
        page.getByRole("checkbox", { name: new RegExp(firstTitle) })
      ).toBeChecked();

      // A GM of the linked campaign who does not own the world sees
      // the same tab on a direct visit to the world page -- with
      // the first GM's tick still on the step.
      await signInAs(page, config, campaignGM, `/worlds/${worldId}`);
      await expect(
        page.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      await openPlotStepsTab(page);
      await expect
        .poll(() => visibleStepTitles(page), { timeout: 30000 })
        .toEqual([secondTitle, firstTitle, thirdTitle]);
      await expect(
        page.getByRole("checkbox", { name: new RegExp(firstTitle) })
      ).toBeChecked();

      // Unticking works too, and persists.
      await signInAs(page, config, gm, `/worlds/${worldId}`);
      await expect(
        page.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      await openPlotStepsTab(page);
      await page
        .getByRole("checkbox", { name: new RegExp(firstTitle) })
        .click();
      await expect
        .poll(
          async () =>
            (await savedSteps()).find((row) => row.id === stepIds[0])?.done,
          { timeout: 30000 }
        )
        .toBe(false);

      // A player in the linked campaign sees no Plot steps tab and no
      // step text, and the database returns no rows to them.
      const playerPage = await playerContext.newPage();
      await signInAs(playerPage, config, player, `/worlds/${worldId}`);
      await expect(
        playerPage.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      await expect(
        playerPage.getByRole("tab", { name: "Plot steps", exact: true })
      ).toHaveCount(0);
      await expect(playerPage.getByText(firstTitle)).toHaveCount(0);
      const { data: playerRows, error: playerError } = await player.client
        .from("world_plot_steps")
        .select("id, title")
        .eq("world_id", worldId);
      expect(playerError).toBeNull();
      expect(playerRows).toEqual([]);
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });

  test("a player's plot-steps address becomes the details address once the GM check settles, and a linked-campaign GM keeps plot steps (#685)", async ({
    browser,
    page,
  }) => {
    const playerContext = await browser.newContext();
    try {
      // A player who opens the plot-steps address sees World Details
      // once the page knows they are not a GM, and the address follows
      // the tab instead of keeping ?tab=plot-steps (#685).
      const playerPage = await playerContext.newPage();
      await signInAs(
        playerPage,
        config,
        player,
        `/worlds/${worldId}?tab=plot-steps`
      );
      await expect(
        playerPage.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      await expect(
        playerPage.getByRole("tab", { name: "Plot steps", exact: true })
      ).toHaveCount(0);
      await expect
        .poll(() => new URL(playerPage.url()).searchParams.get("tab"), {
          timeout: 30000,
        })
        .toBe("details");
      await expect(playerPage.getByText(firstTitle)).toHaveCount(0);

      // A GM of the linked campaign who does not own the world opens the
      // same address directly: their fetched GM check lands after the
      // page opens, and they stay on plot steps -- address and steps
      // alike (#685).
      await signInAs(page, config, campaignGM, `/worlds/${worldId}?tab=plot-steps`);
      await expect(page.getByText(firstTitle)).toBeVisible({ timeout: 30000 });
      await expect(page.getByText(secondTitle)).toBeVisible({ timeout: 30000 });
      expect(new URL(page.url()).searchParams.get("tab")).toBe("plot-steps");
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });
});
