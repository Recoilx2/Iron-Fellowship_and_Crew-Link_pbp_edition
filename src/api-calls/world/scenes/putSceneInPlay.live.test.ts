import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { updateCampaignWorld } from "api-calls/campaign/updateCampaignWorld";
import { createWorld } from "api-calls/world/createWorld";
import { putSceneInPlay } from "./putSceneInPlay";

const config = liveStackConfig();

/**
 * Putting a world scene in play end to end (#851): a world GM's call
 * sets the scene's status to in play and the status trigger records
 * when; a second scene joins it, since nothing fences one scene in play
 * per world; and a player in a campaign linked to the world, a stranger
 * and a signed-out caller are all refused, leaving the scene upcoming.
 * It skips without a stack, like every other live test.
 */
describe.skipIf(!config)("putting a world scene in play end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let worldId: string | undefined;
  let campaignId: string | undefined;

  async function signInAs(person: LivePerson): Promise<void> {
    const { error } = await getSupabaseClient().auth.signInWithPassword({
      email: person.email,
      password: person.password,
    });
    if (error) throw error;
  }

  async function signOut(): Promise<void> {
    await getSupabaseClient().auth.signOut();
  }

  afterEach(async () => {
    await signOut().catch(() => {});
    if (campaignId) {
      await adminClient(cfg).from("campaigns").delete().eq("id", campaignId);
      campaignId = undefined;
    }
    if (worldId) {
      await adminClient(cfg).from("worlds").delete().eq("id", worldId);
      worldId = undefined;
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  /**
   * A world its owner GM runs, with one chapter; a player who is only a
   * member of a campaign linked to the world; and a signed-in stranger
   * with no part in it.
   */
  async function setUp() {
    const owner = await createPerson(cfg, "owner");
    const player = await createPerson(cfg, "player");
    const stranger = await createPerson(cfg, "stranger");
    people.push(owner, player, stranger);

    await signInAs(owner);
    const world = await createWorld({ name: "Story world" });
    worldId = world;
    await signOut();

    // A solo campaign's founder is a player, so linking it to the world
    // gives the player a seat at the table without any GM rights there.
    await signInAs(player);
    campaignId = await createCampaign({
      uid: player.userId,
      campaignName: "Story campaign",
      campaignType: CampaignType.Solo,
    });
    await updateCampaignWorld({ campaignId, gmIds: [], worldId: world });
    await signOut();

    const chapter = await owner.client
      .from("world_chapters")
      .insert({ world_id: world, title: "Arrival", sort_order: 1 })
      .select("id")
      .single();
    expect(chapter.error).toBeNull();
    if (!chapter.data) throw new Error("chapter insert returned no row");
    const chapterId = (chapter.data as { id: string }).id;

    const insertScene = (title: string, sortOrder: number) =>
      owner.client
        .from("world_scenes")
        .insert({
          world_id: world,
          chapter_id: chapterId,
          title,
          sort_order: sortOrder,
        })
        .select("id")
        .single();

    const first = await insertScene("The harbour", 1);
    const second = await insertScene("The gate", 2);
    const waiting = await insertScene("The long night", 3);
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(waiting.error).toBeNull();
    const idOf = (row: { data: unknown }): string =>
      (row.data as { id: string }).id;

    return {
      owner,
      player,
      stranger,
      worldId: world,
      firstId: idOf(first),
      secondId: idOf(second),
      waitingId: idOf(waiting),
    };
  }

  async function storedScene(sceneId: string) {
    const { data, error } = await adminClient(cfg)
      .from("world_scenes")
      .select("status,outcome,outcome_note,status_changed_at")
      .eq("id", sceneId)
      .single();
    expect(error).toBeNull();
    return data as {
      status: string;
      outcome: string;
      outcome_note: string;
      status_changed_at: string;
    };
  }

  it("sets a scene in play and records when, and a second scene joins it", { timeout: 120000 }, async () => {
    const { owner, worldId: world, firstId, secondId } = await setUp();

    // A stamp from the past, so a change of status has to move it.
    const stamped = await adminClient(cfg)
      .from("world_scenes")
      .update({ status_changed_at: "2020-01-01T00:00:00.000Z" })
      .eq("id", firstId)
      .select("id");
    expect(stamped.error).toBeNull();

    await signInAs(owner);
    await putSceneInPlay({ worldId: world, sceneId: firstId });
    const first = await storedScene(firstId);
    expect(first.status).toBe("in_play");
    // A scene in play has no outcome: nothing said how it went.
    expect(first.outcome).toBe("none");
    expect(first.outcome_note).toBe("");
    // The status trigger restamped when the new status began.
    expect(new Date(first.status_changed_at).getTime()).toBeGreaterThan(
      new Date("2021-01-01T00:00:00.000Z").getTime()
    );

    // Several scenes can be in play at once: putting the second in play
    // leaves the first where it was.
    await putSceneInPlay({ worldId: world, sceneId: secondId });
    expect((await storedScene(secondId)).status).toBe("in_play");
    expect((await storedScene(firstId)).status).toBe("in_play");
  });

  it("refuses a player in the linked campaign, a stranger and a signed-out caller, changing nothing", { timeout: 120000 }, async () => {
    const { player, stranger, worldId: world, waitingId } = await setUp();

    for (const caller of [player, stranger]) {
      await signInAs(caller);
      await expect(
        putSceneInPlay({ worldId: world, sceneId: waitingId })
      ).rejects.toBeDefined();
      expect((await storedScene(waitingId)).status).toBe("upcoming");
    }

    // Signed out, the call reaches the row with no token: refused too.
    await signOut();
    await expect(
      putSceneInPlay({ worldId: world, sceneId: waitingId })
    ).rejects.toBeDefined();
    expect((await storedScene(waitingId)).status).toBe("upcoming");
  });
});
