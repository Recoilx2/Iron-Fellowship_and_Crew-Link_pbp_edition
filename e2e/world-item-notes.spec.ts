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
 * World item notes read through the Note document module (spec #424,
 * ticket #427): a GM writes an NPC's public notes in its editor, reloads
 * and sees them again, and a player who can see the shared NPC reads the
 * same public notes. The editor is seeded through the module's
 * saved-copy follower and live-synced by the note server, so the reload
 * proves the text round-trips without any direct saved-copy read.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("world item notes", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  let npcId: string;
  const campaignName = `E2E World Item Notes ${Date.now()}`;
  const npcName = `E2E Elder ${Date.now()}`;
  const notesText = `E2E NPC public notes ${Date.now()} the harbor bell rings`;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-world-notes-gm");
    player = await createPerson(config, "e2e-world-notes-player");
    people = [gm, player];
    // Guided by default: the GM is the world owner and writes the NPC's
    // public notes; the joined player reads those same notes.
    campaignId = await createCampaignAs(gm, campaignName);
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Notes world",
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
    npcId = crypto.randomUUID();
    const { error: npcError } = await gm.client.from("world_npcs").insert({
      id: npcId,
      world_id: worldId,
      name: npcName,
      shared_with_players: true,
    });
    if (npcError) {
      throw new Error(`e2e: could not create NPC: ${npcError.message}`);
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

  async function openNPCNotes(page: Page) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await expect(
      sections.getByRole("tab", { name: "NPCs", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(npcName)).toBeVisible();
    await page.getByText(npcName).first().click();
    const editor = page.getByRole("textbox", { name: "Note text" });
    await expect(editor).toBeVisible();
    return editor;
  }

  // The note server persists its copy with a delay of up to 10
  // seconds, so a reload right after typing can re-seed the old text.
  // Poll the saved copy first, as the outline second-page spec does,
  // so the reload below is deterministic (ticket #469).
  async function savedNotesText(): Promise<string> {
    const { data: noteRows, error: noteError } = await gm.client
      .from("world_notes")
      .select("id")
      .eq("npc_id", npcId)
      .eq("gm_only", false);
    expect(noteError).toBeNull();
    const noteId = (noteRows?.[0] as { id?: unknown } | undefined)?.id;
    if (typeof noteId !== "string") {
      return "";
    }
    const { data, error } = await gm.client
      .from("world_note_contents")
      .select("content")
      .eq("note_id", noteId);
    expect(error).toBeNull();
    const content = (data?.[0] as { content?: unknown } | undefined)?.content;
    if (typeof content !== "string") {
      return "";
    }
    return decodeNoteText(content)
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .join("\n");
  }

  test("the GM writes an NPC's notes and reloads to see them; a player reads the public notes", async ({
    browser,
    page,
  }) => {
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();

    const editor = await openNPCNotes(page);
    await editor.click();
    await page.keyboard.type(notesText);
    await expect(editor).toContainText(notesText);
    await expect
      .poll(() => savedNotesText(), { timeout: 30000 })
      .toBe(notesText);

    await page.reload();
    const reloadedEditor = await openNPCNotes(page);
    await expect(reloadedEditor).toContainText(notesText);

    const playerContext = await browser.newContext();
    try {
      const playerPage = await playerContext.newPage();
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await expect(playerPage.getByRole("tab", { name: "Chat" })).toBeVisible();

      const playerEditor = await openNPCNotes(playerPage);
      await expect(playerEditor).toContainText(notesText);
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });
});
