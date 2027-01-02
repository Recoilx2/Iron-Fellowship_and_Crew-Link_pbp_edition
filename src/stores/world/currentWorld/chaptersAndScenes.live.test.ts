import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import {
  createPerson,
  deletePerson,
  liveStackConfig,
  waitFor,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { updateCampaignWorld } from "api-calls/campaign/updateCampaignWorld";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { createWorld } from "api-calls/world/createWorld";
import { deleteWorld } from "api-calls/world/deleteWorld";
import {
  listenToWorldChapters,
  type WorldChapterRow,
} from "stores/world/currentWorld/chapters/listenToWorldChapters";
import {
  listenToWorldScenes,
  type WorldSceneRow,
} from "stores/world/currentWorld/scenes/listenToWorldScenes";
import { sortedChapters } from "stores/world/currentWorld/chapters/sortedChapters";
import { sortedScenes } from "stores/world/currentWorld/scenes/sortedScenes";

/**
 * The world store's chapters and scenes listeners against the stack
 * (#826): a world GM hears a co-GM's new scene and a chapter rename at
 * once, in story order, and a player's listener receives no chapter or
 * scene row at all. Sub-10 s waits prove the broadcast arrives live —
 * the 10 s reconcile alone cannot satisfy them.
 */

const config = liveStackConfig();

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

describe.skipIf(!config)("world chapters and scenes end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  const unsubscribes: Array<() => void> = [];

  afterEach(async () => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  /** Owner creates a world; the campaign GM links it and the player joins. */
  async function setUpLinkedWorld(): Promise<{
    owner: LivePerson;
    campaignGM: LivePerson;
    player: LivePerson;
    worldId: string;
  }> {
    const owner = await createPerson(cfg, "owner");
    const campaignGM = await createPerson(cfg, "campaignGM");
    const player = await createPerson(cfg, "player");
    people.push(owner, campaignGM, player);

    await signInAs(owner);
    const worldId = await createWorld({ name: "Story world" });
    await signOut();
    await signInAs(campaignGM);
    const campaignId = await createCampaign({
      uid: campaignGM.userId,
      campaignName: "Story campaign",
      campaignType: CampaignType.Coop,
    });
    await updateCampaignWorld({ campaignId, gmIds: [], worldId });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { owner, campaignGM, player, worldId };
  }

  async function insertChapter(
    writer: LivePerson,
    worldId: string,
    title: string,
    sortOrder: number
  ): Promise<string> {
    const { data, error } = await writer.client
      .from("world_chapters")
      .insert({ world_id: worldId, title, sort_order: sortOrder })
      .select("id")
      .single();
    if (error || !data) {
      throw error ?? new Error("chapter insert returned no row");
    }
    return data.id as string;
  }

  async function insertScene(
    writer: LivePerson,
    worldId: string,
    chapterId: string,
    title: string,
    sortOrder: number
  ): Promise<string> {
    const { data, error } = await writer.client
      .from("world_scenes")
      .insert({
        world_id: worldId,
        chapter_id: chapterId,
        title,
        sort_order: sortOrder,
      })
      .select("id")
      .single();
    if (error || !data) {
      throw error ?? new Error("scene insert returned no row");
    }
    return data.id as string;
  }

  it("delivers a co-GM's new scene and a chapter rename to a world GM's listeners, in story order", { timeout: 120000 }, async () => {
    const { owner, campaignGM, worldId } = await setUpLinkedWorld();

    // The owner (a world GM) stocks one chapter before the other GM's
    // store has loaded anything.
    const arrivalId = await insertChapter(owner, worldId, "Arrival", 1);

    // The campaign GM is a world GM through the linked campaign: both
    // listeners run under the GM topics.
    await signInAs(campaignGM);
    let chapters: WorldChapterRow[] = [];
    let scenes: WorldSceneRow[] = [];
    unsubscribes.push(
      listenToWorldChapters(
        worldId,
        (rows) => {
          chapters = rows;
        },
        () => {},
        true
      )
    );
    unsubscribes.push(
      listenToWorldScenes(
        worldId,
        (rows) => {
          scenes = rows;
        },
        () => {},
        true
      )
    );
    await waitFor(() =>
      chapters.some((chapter) => chapter.id === arrivalId) ? chapters : null
    );

    // A co-GM's new scene arrives live, well inside the reconcile window.
    const harbourId = await insertScene(
      owner,
      worldId,
      arrivalId,
      "The harbour",
      1
    );
    await waitFor(
      () => (scenes.some((scene) => scene.id === harbourId) ? scenes : null),
      8000
    );
    expect(scenes.map((scene) => scene.id)).toEqual([harbourId]);

    // A chapter rename arrives live too, without a reload.
    const rename = await owner.client
      .from("world_chapters")
      .update({ title: "Arrival at the docks" })
      .eq("id", arrivalId)
      .select("id");
    expect(rename.error).toBeNull();
    await waitFor(
      () =>
        chapters.some(
          (chapter) =>
            chapter.id === arrivalId &&
            chapter.title === "Arrival at the docks"
        )
          ? chapters
          : null,
      8000
    );

    // A second chapter and its scene arrive live, and the store lists the
    // scenes in story order: chapter order, then scene order.
    const descentId = await insertChapter(owner, worldId, "Descent", 2);
    const deepId = await insertScene(
      owner,
      worldId,
      descentId,
      "The deep road",
      1
    );
    await waitFor(
      () =>
        chapters.length === 2 && scenes.length === 2 ? chapters : null,
      8000
    );
    const chapterMap = Object.fromEntries(
      chapters.map((chapter) => [chapter.id, chapter])
    );
    const sceneMap = Object.fromEntries(
      scenes.map((scene) => [scene.id, scene])
    );
    expect(sortedChapters(chapterMap).map((chapter) => chapter.id)).toEqual([
      arrivalId,
      descentId,
    ]);
    expect(sortedScenes(sceneMap, chapterMap).map((scene) => scene.id)).toEqual(
      [harbourId, deepId]
    );

    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    await signOut();
    await signInAs(owner);
    await deleteWorld(worldId);
  });

  it("delivers no chapter or scene row to a player's listener", { timeout: 120000 }, async () => {
    const { owner, player, worldId } = await setUpLinkedWorld();

    // The world already holds a chapter and a scene when the player's
    // listeners start.
    const arrivalId = await insertChapter(owner, worldId, "Arrival", 1);
    await insertScene(owner, worldId, arrivalId, "The harbour", 1);

    await signInAs(player);
    let chapterSnapshots = 0;
    let sceneSnapshots = 0;
    let chapters: WorldChapterRow[] = [];
    let scenes: WorldSceneRow[] = [];
    unsubscribes.push(
      listenToWorldChapters(
        worldId,
        (rows) => {
          chapterSnapshots += 1;
          chapters = rows;
        },
        () => {},
        false
      )
    );
    unsubscribes.push(
      listenToWorldScenes(
        worldId,
        (rows) => {
          sceneSnapshots += 1;
          scenes = rows;
        },
        () => {},
        false
      )
    );

    // The first snapshot settles: a player reads no row at all.
    await waitFor(() => (chapterSnapshots > 0 ? chapterSnapshots : null));
    await waitFor(() => (sceneSnapshots > 0 ? sceneSnapshots : null));
    expect(chapters).toEqual([]);
    expect(scenes).toEqual([]);

    // Reads are what the empty listener reports: row-level security
    // gives a player nothing, direct or through the listener.
    const playerChapters = await player.client
      .from("world_chapters")
      .select("id")
      .eq("world_id", worldId);
    expect(playerChapters.error).toBeNull();
    expect(playerChapters.data ?? []).toEqual([]);
    const playerScenes = await player.client
      .from("world_scenes")
      .select("id")
      .eq("world_id", worldId);
    expect(playerScenes.error).toBeNull();
    expect(playerScenes.data ?? []).toEqual([]);

    // A row the GM adds afterwards never reaches the player, even
    // before the reconcile tick would have had a chance to fetch it.
    await insertChapter(owner, worldId, "Descent", 2);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(chapters).toEqual([]);
    expect(scenes).toEqual([]);

    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    await signOut();
    await signInAs(owner);
    await deleteWorld(worldId);
  });
});
