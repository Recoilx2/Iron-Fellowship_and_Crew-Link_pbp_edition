import type { Page } from "@playwright/test";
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
 * A world's introduction shows to its campaign's players (ticket
 * #368): the GM writes Markdown on the world page, reloads and sees
 * it again, and a player in the linked campaign reads it on the
 * campaign's World tab. An empty introduction shows the player
 * nothing, and a person outside the world's campaigns cannot read
 * the introduction at all. The field is debounced on the client, so
 * the test polls the saved row before reloading.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("world introduction", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const campaignName = `E2E World Introduction ${Date.now()}`;
  const worldName = "E2E Introduction world";
  const introductionText = `E2E introduction ${Date.now()} the harbor bell rings`;
  let gm: E2EPerson;
  let player: E2EPerson;
  let outsider: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-world-intro-gm");
    player = await createPerson(config, "e2e-world-intro-player");
    outsider = await createPerson(config, "e2e-world-intro-outsider");
    people = [gm, player, outsider];
    // Guided: the player reads the introduction in the linked
    // campaign; the GM edits it as the world owner on the world page.
    // The outsider never joins, so the world's rows stay invisible.
    campaignId = await createCampaignAs(gm, campaignName);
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
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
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

  async function openWorldIntroduction(page: Page) {
    // The GM edits on the world page, whose details tab is the default.
    const introduction = page.getByLabel("Introduction", { exact: true });
    await expect(introduction).toBeVisible();
    return introduction;
  }

  async function openCampaignWorldTab(page: Page) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await expect(
      sections.getByRole("tab", { name: "World", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "World", exact: true }).click();
    // Wait for the sheet itself to render, so a later "shows nothing"
    // assertion cannot pass vacuously before it loads.
    await expect(
      page.getByRole("heading", { name: worldName })
    ).toBeVisible();
  }

  async function savedIntroduction(): Promise<string> {
    const { data, error } = await gm.client
      .from("worlds")
      .select("introduction")
      .eq("id", worldId)
      .single();
    expect(error).toBeNull();
    return (data?.introduction as string | null) ?? "";
  }

  test("the GM writes an introduction and a player in the campaign reads it on the world tab", async ({
    browser,
    page,
  }) => {
    const playerContext = await browser.newContext();
    try {
      const playerPage = await playerContext.newPage();
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await expect(
        playerPage.getByRole("tab", { name: "Chat" })
      ).toBeVisible();

      // An empty introduction shows the player nothing.
      await openCampaignWorldTab(playerPage);
      await expect(
        playerPage.getByText("Introduction", { exact: true })
      ).toHaveCount(0);

      // The GM writes the introduction on the world page.
      await signInAs(page, config, gm, `/worlds/${worldId}`);
      const introduction = await openWorldIntroduction(page);
      await introduction.fill(introductionText);
      await expect
        .poll(() => savedIntroduction(), { timeout: 30000 })
        .toBe(introductionText);

      await page.reload();
      const reloadedIntroduction = await openWorldIntroduction(page);
      await expect(reloadedIntroduction).toHaveValue(introductionText);

      // Nobody outside the world's campaigns reads it.
      const { data: outsiderRows, error: outsiderError } = await outsider.client
        .from("worlds")
        .select("introduction")
        .eq("id", worldId);
      expect(outsiderError).toBeNull();
      expect(outsiderRows).toEqual([]);

      // The player reads it on the campaign's world tab.
      await playerPage.reload();
      await expect(
        playerPage.getByRole("tab", { name: "Chat" })
      ).toBeVisible();
      await openCampaignWorldTab(playerPage);
      await expect(playerPage.getByText(introductionText)).toBeVisible();
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });

  test("an introduction of only whitespace saves empty (#685)", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/worlds/${worldId}`);
    const introduction = await openWorldIntroduction(page);

    // Guard against a vacuous pass: the stored introduction starts
    // non-empty, so the blank save below is a real transition.
    await introduction.fill(introductionText);
    await expect
      .poll(() => savedIntroduction(), { timeout: 30000 })
      .toBe(introductionText);

    // Typing only spaces and leaving the field saves an empty
    // introduction, not the spaces (#685).
    await introduction.fill("   ");
    await expect
      .poll(() => savedIntroduction(), { timeout: 30000 })
      .toBe("");

    // The field reloads empty rather than as the spaces that were typed.
    await page.reload();
    const reloaded = await openWorldIntroduction(page);
    await expect(reloaded).toHaveValue("");
  });
});
