import { test, expect, type Page } from "@playwright/test";
import { decodeNoteText } from "../src/api-calls/notes/noteText";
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
 * The world description through the Note document module (spec #424,
 * ticket #429): a GM edits the description on the world page, reloads
 * and sees it again, and a player in a linked guided campaign reads the
 * same description on the campaign's World tab. The editor is live on
 * the note server either way; the sheet only seeds from the saved copy.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("world description", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const campaignName = `E2E World Description ${Date.now()}`;
  const descriptionText = `E2E world description ${Date.now()} the harbor bell rings`;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-world-desc-gm");
    player = await createPerson(config, "e2e-world-desc-player");
    people = [gm, player];
    // Guided: the player reads the description in the linked campaign;
    // the GM edits it as the world owner on the world page.
    campaignId = await createCampaignAs(gm, campaignName);
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Description world",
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

  async function openWorldDescription(page: Page) {
    const editor = page.getByRole("textbox", { name: "Note text" });
    await expect(editor).toBeVisible();
    return editor;
  }

  // The note server persists its copy to the world row with a delay of
  // up to 10 seconds, so a reload right after typing can re-seed the
  // old text. Poll the saved copy first, as the outline second-page
  // spec does, so the reload below is deterministic (ticket #469).
  async function savedDescriptionText(): Promise<string> {
    const { data, error } = await gm.client
      .from("worlds")
      .select("description")
      .eq("id", worldId);
    expect(error).toBeNull();
    const description = (data?.[0] as { description?: unknown } | undefined)
      ?.description;
    if (typeof description !== "string") {
      return "";
    }
    return decodeNoteText(description)
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .join("\n");
  }

  test("the GM edits the world description and reloads to see it; a guided player reads it", async ({
    browser,
    page,
  }) => {
    await signInAs(page, config, gm, `/worlds/${worldId}`);

    const editor = await openWorldDescription(page);
    await editor.click();
    await page.keyboard.type(descriptionText);
    await expect(editor).toContainText(descriptionText);
    await expect
      .poll(() => savedDescriptionText(), { timeout: 30000 })
      .toBe(descriptionText);

    await page.reload();
    const reloadedEditor = await openWorldDescription(page);
    await expect(reloadedEditor).toContainText(descriptionText);

    const playerContext = await browser.newContext();
    try {
      const playerPage = await playerContext.newPage();
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await expect(playerPage.getByRole("tab", { name: "Chat" })).toBeVisible();

      const sections = playerPage.getByRole("tablist", {
        name: "Campaign sections",
      });
      await sections.getByRole("tab", { name: "World", exact: true }).click();

      const playerEditor = await openWorldDescription(playerPage);
      await expect(playerEditor).toContainText(descriptionText);
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });
});
