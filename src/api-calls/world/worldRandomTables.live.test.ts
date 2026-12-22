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
  createWorldRandomTable,
  deleteWorldRandomTable,
  listWorldRandomTables,
  listenToWorldRandomTables,
  updateWorldRandomTable,
  type WorldRandomTableRow,
} from "api-calls/world/worldRandomTables";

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

const weatherRows = [
  { low: 1, high: 3, result: "Calm" },
  { low: 4, high: 6, result: "Storm" },
];

describe.skipIf(!config)("world random tables end to end", () => {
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
    outsider: LivePerson;
    worldId: string;
    campaignId: string;
  }> {
    const owner = await createPerson(cfg, "owner");
    const campaignGM = await createPerson(cfg, "campaignGM");
    const player = await createPerson(cfg, "player");
    const outsider = await createPerson(cfg, "outsider");
    people.push(owner, campaignGM, player, outsider);

    await signInAs(owner);
    const worldId = await createWorld({ name: "Random tables world" });
    await signOut();
    await signInAs(campaignGM);
    const campaignId = await createCampaign({
      uid: campaignGM.userId,
      campaignName: "Random tables campaign",
      campaignType: CampaignType.Coop,
    });
    await updateCampaignWorld({ campaignId, gmIds: [], worldId });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { owner, campaignGM, player, outsider, worldId, campaignId };
  }

  it("lets world GMs read and write every table while players read only shared ones and non-members none", { timeout: 120000 }, async () => {
    const { owner, campaignGM, player, outsider, worldId } =
      await setUpLinkedWorld();

    // The owner stocks a shared table players may read and a table
    // only world GMs may see.
    await signInAs(owner);
    const shared = await createWorldRandomTable({
      worldId,
      name: "Weather",
      sharedWithPlayers: true,
      dieSize: 6,
      rows: weatherRows,
    });
    const hidden = await createWorldRandomTable({
      worldId,
      name: "Ambushes",
      sharedWithPlayers: false,
      dieSize: 6,
      rows: weatherRows,
    });
    expect(shared.world_id).toBe(worldId);
    expect(hidden.shared_with_players).toBe(false);
    expect(
      (await listWorldRandomTables({ worldId })).map((row) => row.id)
    ).toEqual([shared.id, hidden.id]);

    // The campaign GM (never a world owner) is a world GM too: they
    // read both tables, rename the hidden one and delete it again.
    await signOut();
    await signInAs(campaignGM);
    expect(
      (await listWorldRandomTables({ worldId })).map((row) => row.id)
    ).toEqual([shared.id, hidden.id]);
    const renamed = await updateWorldRandomTable({
      randomTableId: hidden.id,
      name: "Ambush tables",
    });
    expect(renamed.name).toBe("Ambush tables");
    await deleteWorldRandomTable({ randomTableId: hidden.id });
    expect(
      (await listWorldRandomTables({ worldId })).map((row) => row.id)
    ).toEqual([shared.id]);
    // Restore the hidden table for the read checks below.
    const restoredHidden = await createWorldRandomTable({
      worldId,
      name: "Ambushes",
      sharedWithPlayers: false,
      dieSize: 6,
      rows: weatherRows,
    });

    // The player in the linked campaign reads only the shared row,
    // through the API and through a direct read alike, and the
    // outsider reads none.
    await signOut();
    await signInAs(player);
    expect(
      (await listWorldRandomTables({ worldId })).map((row) => row.id)
    ).toEqual([shared.id]);
    const playerRows = await player.client
      .from("world_random_tables")
      .select("id, name, shared_with_players")
      .eq("world_id", worldId);
    expect(playerRows.error).toBeNull();
    expect((playerRows.data ?? []).map((row) => row.id)).toEqual([
      shared.id,
    ]);
    const outsiderRows = await outsider.client
      .from("world_random_tables")
      .select("id, name")
      .eq("world_id", worldId);
    expect(outsiderRows.error).toBeNull();
    expect(outsiderRows.data ?? []).toEqual([]);

    // The player cannot write, through the API or directly.
    await expect(
      createWorldRandomTable({
        worldId,
        name: "Player table",
        dieSize: 6,
        rows: weatherRows,
      })
    ).rejects.toBeTruthy();
    await expect(
      updateWorldRandomTable({
        randomTableId: shared.id,
        name: "Player rename",
      })
    ).rejects.toBeTruthy();
    await expect(
      deleteWorldRandomTable({ randomTableId: shared.id })
    ).rejects.toBeTruthy();
    const playerInsert = await player.client
      .from("world_random_tables")
      .insert({
        world_id: worldId,
        name: "Player table",
        shared_with_players: true,
        die_size: 6,
        rows: weatherRows,
      })
      .select("id");
    expect(playerInsert.error).not.toBeNull();
    expect(playerInsert.data ?? []).toEqual([]);
    const playerUpdate = await player.client
      .from("world_random_tables")
      .update({ name: "Player rename" })
      .eq("id", shared.id)
      .select("id");
    expect(playerUpdate.error).toBeNull();
    expect(playerUpdate.data ?? []).toEqual([]);
    const playerDelete = await player.client
      .from("world_random_tables")
      .delete()
      .eq("id", shared.id)
      .select("id");
    expect(playerDelete.error).toBeNull();
    expect(playerDelete.data ?? []).toEqual([]);
    const unchanged = await owner.client
      .from("world_random_tables")
      .select("id, name")
      .eq("world_id", worldId)
      .order("created_at", { ascending: true });
    expect(unchanged.error).toBeNull();
    expect((unchanged.data ?? []).map((row) => [row.id, row.name])).toEqual([
      [shared.id, "Weather"],
      [restoredHidden.id, "Ambushes"],
    ]);

    // Positive control: the campaign GM's listener (isGM) hears
    // unshared tables live on the GM topics, including a live
    // insert and a live delete of a hidden table.
    await signOut();
    await signInAs(campaignGM);
    let gmLatest: WorldRandomTableRow[] = [];
    const stopGMListener = listenToWorldRandomTables(
      worldId,
      (tables) => {
        gmLatest = tables;
      },
      () => {},
      true
    );
    unsubscribes.push(stopGMListener);
    await waitFor(() => (gmLatest.length >= 2 ? gmLatest : null));
    expect(gmLatest.map((table) => table.id)).toEqual([
      shared.id,
      restoredHidden.id,
    ]);
    const gmLiveInsert = await owner.client
      .from("world_random_tables")
      .insert({
        world_id: worldId,
        name: "GM-only live",
        shared_with_players: false,
        die_size: 6,
        rows: weatherRows,
      })
      .select("id")
      .single();
    expect(gmLiveInsert.error).toBeNull();
    if (!gmLiveInsert.data) throw new Error("live insert returned no row");
    await waitFor(
      () =>
        gmLatest.some((table) => table.id === gmLiveInsert.data.id)
          ? gmLatest
          : null,
      8000
    );
    const gmLiveDelete = await owner.client
      .from("world_random_tables")
      .delete()
      .eq("id", gmLiveInsert.data.id);
    expect(gmLiveDelete.error).toBeNull();
    await waitFor(
      () =>
        !gmLatest.some((table) => table.id === gmLiveInsert.data.id) &&
        gmLatest.some((table) => table.id === shared.id)
          ? gmLatest
          : null,
      8000
    );
    stopGMListener();

    // The player's listener starts from the shared table only. A
    // table the GM inserts unshared is never delivered; the moment
    // the GM shares it, it arrives live, and unsharing it again
    // drops it live. A second table left unshared never arrives.
    await signOut();
    await signInAs(player);
    let latest: WorldRandomTableRow[] = [];
    const seenIds = new Set<string>();
    const stopPlayerListener = listenToWorldRandomTables(
      worldId,
      (tables) => {
        latest = tables;
        for (const table of tables) seenIds.add(table.id);
      },
      // Listener errors never throw here: the channel closes when
      // the singleton's identity later switches, and a throw from
      // onError escapes as an unhandled error that fails the whole
      // run. The row assertions below are the proof; a dead channel
      // fails them by timeout instead.
      () => {}
    );
    unsubscribes.push(stopPlayerListener);
    await waitFor(() =>
      latest.some((table) => table.id === shared.id) ? latest : null
    );
    expect(latest.map((table) => table.id)).toEqual([shared.id]);

    const liveInsert = await owner.client
      .from("world_random_tables")
      .insert({
        world_id: worldId,
        name: "Omens",
        shared_with_players: false,
        die_size: 6,
        rows: weatherRows,
      })
      .select("id")
      .single();
    expect(liveInsert.error).toBeNull();
    if (!liveInsert.data) throw new Error("live insert returned no row");
    const liveId = liveInsert.data.id;
    // Sub-10s waits prove the broadcast arrives live: the 10 s
    // reconcile alone cannot satisfy them.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(latest.map((table) => table.id)).toEqual([shared.id]);
    expect(seenIds.has(liveId)).toBe(false);

    const shareLive = await owner.client
      .from("world_random_tables")
      .update({ shared_with_players: true })
      .eq("id", liveId)
      .select("id");
    expect(shareLive.error).toBeNull();
    expect(shareLive.data ?? []).toHaveLength(1);
    await waitFor(
      () => (latest.some((table) => table.id === liveId) ? latest : null),
      8000
    );

    const unshareLive = await owner.client
      .from("world_random_tables")
      .update({ shared_with_players: false })
      .eq("id", liveId)
      .select("id");
    expect(unshareLive.error).toBeNull();
    await waitFor(
      () =>
        !latest.some((table) => table.id === liveId) &&
        latest.some((table) => table.id === shared.id)
          ? latest
          : null,
      8000
    );

    const neverShared = await owner.client
      .from("world_random_tables")
      .insert({
        world_id: worldId,
        name: "Secrets",
        shared_with_players: false,
        die_size: 6,
        rows: weatherRows,
      })
      .select("id")
      .single();
    expect(neverShared.error).toBeNull();
    if (!neverShared.data) throw new Error("live insert returned no row");
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(latest.map((table) => table.id)).toEqual([shared.id]);
    expect(seenIds.has(neverShared.data.id)).toBe(false);
    stopPlayerListener();

    // Cleanup: the owner deletes the world; the tables cascade away.
    await signOut();
    await signInAs(owner);
    await deleteWorld(worldId);
    const gone = await owner.client
      .from("world_random_tables")
      .select("id")
      .eq("world_id", worldId);
    expect(gone.error).toBeNull();
    expect(gone.data ?? []).toEqual([]);
  });
});
