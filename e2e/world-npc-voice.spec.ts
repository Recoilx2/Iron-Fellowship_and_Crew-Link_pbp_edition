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
 * World NPC voice (ticket #360): the GM writes how an NPC talks in the
 * NPC editor, reloads and sees it again, and a player who can see the
 * shared NPC reads the same voice. The field is debounced on the
 * client, so the test polls the saved row before reloading.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("world NPC voice", () => {
  // The player's read of the shared NPC's notes has the GM-held part
  // refused 403 while the voice under test reads fine; the browser logs
  // the refused request. Declared here, for this spec only (#986).
  test.use({
    allowedConsoleStatuses: {
      statuses: [
        {
          status: 403,
          reason:
            "the player's read of the shared NPC's notes has the GM-held part refused 403 while the voice under test reads fine; the browser logs the refused request",
        },
      ],
    },
  });
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  let npcId: string;
  const campaignName = `E2E NPC Voice ${Date.now()}`;
  const npcName = `E2E Voice Elder ${Date.now()}`;
  const voiceText = `E2E voice ${Date.now()} speaks in short, clipped sentences`;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-npc-voice-gm");
    player = await createPerson(config, "e2e-npc-voice-player");
    people = [gm, player];
    // Guided by default: the GM is the world owner and writes the NPC's
    // voice; the joined player reads it on the shared NPC.
    campaignId = await createCampaignAs(gm, campaignName);
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Voice world",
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

  async function openNPCVoice(page: Page) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await expect(
      sections.getByRole("tab", { name: "NPCs", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(npcName)).toBeVisible();
    await page.getByText(npcName).first().click();
    const voice = page.getByLabel("Voice", { exact: true });
    await expect(voice).toBeVisible();
    return voice;
  }

  async function savedVoice(): Promise<string> {
    const { data, error } = await gm.client
      .from("world_npcs")
      .select("voice")
      .eq("id", npcId)
      .single();
    expect(error).toBeNull();
    return (data?.voice as string | null) ?? "";
  }

  test("the GM writes an NPC's voice and reloads to see it; a player reads it", async ({
    browser,
    page,
  }) => {
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();

    const voice = await openNPCVoice(page);
    await voice.fill(voiceText);
    await expect
      .poll(() => savedVoice(), { timeout: 30000 })
      .toBe(voiceText);

    await page.reload();
    const reloadedVoice = await openNPCVoice(page);
    await expect(reloadedVoice).toHaveValue(voiceText);

    const playerContext = await browser.newContext();
    try {
      const playerPage = await playerContext.newPage();
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await expect(playerPage.getByRole("tab", { name: "Chat" })).toBeVisible();

      const playerVoice = await openNPCVoice(playerPage);
      await expect(playerVoice).toHaveValue(voiceText);
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });
});
