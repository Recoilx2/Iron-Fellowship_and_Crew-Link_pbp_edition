import { test, expect, type Page } from "@playwright/test";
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

/**
 * Starting a campaign from any playset's page (#391, spec #250): a
 * second signed-in user (not the playset's creator) opens Start
 * campaign in the playset header, fills the create-campaign form and
 * lands on the new campaign, where the copied NPC shows. Editing the
 * copied NPC's voice leaves the playset's NPC unchanged.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Start From Playset ${stamp}`;
const npcName = `E2E Copied Harbour Master ${stamp}`;
const originalVoice = `E2E original voice ${stamp}`;
const editedVoice = `E2E edited voice ${stamp} speaks in short, clipped sentences`;
const campaignName = `E2E Started Campaign ${stamp}`;

test.describe("start a campaign from a playset", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let secondGm: E2EPerson;
  let playsetId: string;
  let npcId: string;
  let campaignId: string | undefined;
  let worldId: string | undefined;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-start-from-playset-creator");
    secondGm = await createPerson(config, "e2e-start-from-playset-gm");

    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };

    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    playsetId = playset.data!.id;

    const npc = await creator.client
      .from("playset_npcs")
      .insert({
        playset_id: playsetId,
        name: npcName,
        voice: originalVoice,
        shared_with_players: true,
      })
      .select("id")
      .single();
    failOn("NPC", npc.error?.message);
    npcId = npc.data!.id;
  });

  test.afterAll(async () => {
    if (config && campaignId) {
      // Capture the copied world before deleting the campaign, in case
      // the test failed before the poll helper read it (#391 review).
      if (!worldId) {
        const { data } = await adminClient(config)
          .from("campaigns")
          .select("world_id")
          .eq("id", campaignId)
          .maybeSingle();
        worldId = data?.world_id ?? undefined;
      }
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (config && worldId) {
      await adminClient(config).from("worlds").delete().eq("id", worldId);
    }
    if (config && playsetId) {
      await adminClient(config).from("playsets").delete().eq("id", playsetId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (secondGm) {
      await deletePerson(config, secondGm.userId).catch(() => {});
    }
  });

  async function openCopiedNPC(page: Page) {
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

  async function savedCopiedVoice(): Promise<string> {
    const { data: campaign, error: campaignError } = await secondGm.client
      .from("campaigns")
      .select("world_id")
      .eq("id", campaignId!)
      .single();
    expect(campaignError).toBeNull();
    worldId = campaign?.world_id as string;
    const { data, error } = await secondGm.client
      .from("world_npcs")
      .select("voice")
      .eq("world_id", worldId)
      .single();
    expect(error).toBeNull();
    return (data?.voice as string | null) ?? "";
  }

  test("a second GM starts a campaign from someone else's playset, edits the copied NPC, and the playset's NPC is unchanged", async ({
    page,
  }) => {
    await signInAs(page, config, secondGm, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Start campaign" })
      .click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Campaign Name", { exact: true }).fill(campaignName);
    // A non-default ruleset pick rides through the same form (#391).
    await dialog.getByLabel("Ruleset").click();
    await page
      .getByRole("option", { name: "Starforged", exact: true })
      .click();
    await dialog.getByRole("button", { name: "Create", exact: true }).click();

    await expect(page).toHaveURL(/\/campaigns\/[^/]+/);
    await expect(
      page.getByRole("heading", { name: campaignName, exact: true })
    ).toBeVisible();
    campaignId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(campaignId).not.toBe("");
    const { data: startedCampaign, error: startedError } =
      await secondGm.client
        .from("campaigns")
        .select("type,ruleset_id")
        .eq("id", campaignId)
        .single();
    expect(startedError).toBeNull();
    expect(startedCampaign?.type).toBe("guided");
    expect(startedCampaign?.ruleset_id).toBe("starforged");

    // The copied NPC is there, carrying the playset NPC's voice.
    const voice = await openCopiedNPC(page);
    await expect(voice).toHaveValue(originalVoice);

    // Editing the copy saves to the campaign's world...
    await voice.fill(editedVoice);
    await expect
      .poll(() => savedCopiedVoice(), { timeout: 30000 })
      .toBe(editedVoice);

    // ...and leaves the playset's NPC exactly as it was.
    const { data, error } = await adminClient(config)
      .from("playset_npcs")
      .select("voice")
      .eq("id", npcId)
      .single();
    expect(error).toBeNull();
    expect(data?.voice).toBe(originalVoice);
  });
});
