import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  joinCampaignAs,
  signInAs,
  stackConfig,
  waitForSavedNoteText,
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
  // The player-side read is refused 403 for the GM-held part of an NPC's
  // notes while the public notes under test read fine; the browser logs
  // the refused request. Declared here, for this spec only (#986).
  test.use({
    allowedConsoleStatuses: {
      statuses: [
        {
          status: 403,
          reason:
            "the player-side read is refused 403 for the GM-held part of an NPC's notes while the public notes under test read fine; the browser logs the refused request",
        },
      ],
    },
  });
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
    // Guided by default: the founder is the campaign's GM (#699) and the
    // world owner, and writes the NPC's public notes; the joined player
    // reads those same notes.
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

  async function openNPCNotes(page: Page, editorCount: number) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await expect(
      sections.getByRole("tab", { name: "NPCs", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(npcName)).toBeVisible();
    await page.getByText(npcName).first().click();
    // A GM sees two note editors, both labelled "Note text": the GM-only
    // notes first, the public notes last. A player sees only the public
    // notes. The GM-only editor can render before the public one, so wait
    // for the full set before picking the last one, which is always the
    // public notes.
    const editors = page.getByRole("textbox", { name: "Note text" });
    await expect(editors).toHaveCount(editorCount);
    const editor = editors.last();
    await expect(editor).toBeVisible();
    return editor;
  }

  async function publicNpcNoteId(): Promise<string> {
    const { data, error } = await gm.client
      .from("world_notes")
      .select("id")
      .eq("npc_id", npcId)
      .eq("gm_only", false);
    expect(error).toBeNull();
    const id = (data?.[0] as { id?: unknown } | undefined)?.id;
    expect(typeof id).toBe("string");
    return id as string;
  }

  test("the GM writes an NPC's notes and reloads to see them; a player reads the public notes", async ({
    browser,
    page,
  }) => {
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();

    const editor = await openNPCNotes(page, 2);
    await editor.click();
    await page.keyboard.type(notesText);
    await expect(editor).toContainText(notesText);
    await waitForSavedNoteText(
      gm.client,
      { kind: "world", id: await publicNpcNoteId() },
      notesText
    );

    await page.reload();
    const reloadedEditor = await openNPCNotes(page, 2);
    await expect(reloadedEditor).toContainText(notesText);

    const playerContext = await browser.newContext();
    try {
      const playerPage = await playerContext.newPage();
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await expect(playerPage.getByRole("tab", { name: "Chat" })).toBeVisible();

      const playerEditor = await openNPCNotes(playerPage, 1);
      await expect(playerEditor).toContainText(notesText);
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });
});
