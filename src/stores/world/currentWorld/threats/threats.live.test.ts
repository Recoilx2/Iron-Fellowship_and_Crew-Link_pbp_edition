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
  listenToWorldThreats,
  type WorldThreatRow,
} from "stores/world/currentWorld/threats/listenToWorldThreats";
import {
  listenToWorldThreatGMDetails,
  type WorldThreatGMDetailsRow,
} from "stores/world/currentWorld/threats/listenToWorldThreatGMDetails";
import { sortedThreats } from "stores/world/currentWorld/threats/sortedThreats";

/**
 * The world store's threats listeners against the stack (#880): a world
 * GM hears a co-GM's new threat, its menace change and its GM details at
 * once, and a player receives only a revealed threat — never its GM
 * details — and loses it the moment it is hidden again. Sub-10 s waits
 * prove the broadcast arrives live: the 10 s reconcile alone cannot
 * satisfy them.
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

describe.skipIf(!config)("world threats end to end", () => {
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
    const worldId = await createWorld({ name: "Threats world" });
    await signOut();
    await signInAs(campaignGM);
    const campaignId = await createCampaign({
      uid: campaignGM.userId,
      campaignName: "Threats campaign",
      campaignType: CampaignType.Coop,
    });
    await updateCampaignWorld({ campaignId, gmIds: [], worldId });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { owner, campaignGM, player, worldId };
  }

  async function insertThreat(
    writer: LivePerson,
    worldId: string,
    row: { name: string; sortOrder: number; revealed: boolean }
  ): Promise<string> {
    const { data, error } = await writer.client
      .from("world_threats")
      .insert({
        world_id: worldId,
        name: row.name,
        sort_order: row.sortOrder,
        shared_with_players: row.revealed,
      })
      .select("id")
      .single();
    if (error || !data) {
      throw error ?? new Error("threat insert returned no row");
    }
    return data.id as string;
  }

  it("delivers a co-GM's new threat, its menace change and its GM details to a world GM's listeners", { timeout: 120000 }, async () => {
    const { owner, campaignGM, worldId } = await setUpLinkedWorld();

    // The owner (a world GM) stocks one hidden threat before the other
    // GM's store has loaded anything.
    const choirId = await insertThreat(owner, worldId, {
      name: "The Drowned Choir",
      sortOrder: 1,
      revealed: false,
    });

    // The campaign GM is a world GM through the linked campaign: both
    // listeners run under the GM topics.
    await signInAs(campaignGM);
    let threats: WorldThreatRow[] = [];
    let details: WorldThreatGMDetailsRow[] = [];
    unsubscribes.push(
      listenToWorldThreats(
        worldId,
        (rows) => {
          threats = rows;
        },
        () => {},
        true
      )
    );
    unsubscribes.push(
      listenToWorldThreatGMDetails(
        worldId,
        (rows) => {
          details = rows;
        },
        () => {}
      )
    );
    await waitFor(() =>
      threats.some((threat) => threat.id === choirId) ? threats : null
    );

    // A co-GM's new threat arrives live, well inside the reconcile window.
    const courtId = await insertThreat(owner, worldId, {
      name: "The Ember Court",
      sortOrder: 2,
      revealed: false,
    });
    await waitFor(() => (threats.length === 2 ? threats : null), 8000);
    expect(
      sortedThreats(
        Object.fromEntries(threats.map((threat) => [threat.id, threat]))
      ).map((threat) => threat.id)
    ).toEqual([choirId, courtId]);

    // A co-GM's menace mark arrives live: a dangerous threat gains eight
    // ticks of its forty.
    const marked = await owner.client.rpc("mark_threat_menace", {
      p_threat_id: choirId,
    });
    expect(marked.error).toBeNull();
    await waitFor(
      () =>
        threats.some((threat) => threat.id === choirId && threat.menace_ticks === 8)
          ? threats
          : null,
      8000
    );

    // The GM details arrive live, and an edit to them shows at once.
    const created = await owner.client
      .from("world_threat_gm_details")
      .insert({ threat_id: choirId, goal: "Drown the harbour" })
      .select("threat_id");
    expect(created.error).toBeNull();
    await waitFor(
      () =>
        details.some(
          (row) => row.threat_id === choirId && row.goal === "Drown the harbour"
        )
          ? details
          : null,
      8000
    );
    const edited = await owner.client
      .from("world_threat_gm_details")
      .update({ when_full: "The harbour floods" })
      .eq("threat_id", choirId)
      .select("threat_id");
    expect(edited.error).toBeNull();
    await waitFor(
      () =>
        details.some(
          (row) =>
            row.threat_id === choirId && row.when_full === "The harbour floods"
        )
          ? details
          : null,
      8000
    );

    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    await signOut();
    await signInAs(owner);
    await deleteWorld(worldId);
  });

  it("delivers a revealed threat without its GM details to a player, and drops it when it is hidden again", { timeout: 120000 }, async () => {
    const { owner, player, worldId } = await setUpLinkedWorld();

    // The world already holds a revealed threat with GM details and a
    // hidden one when the player's listener starts.
    const revealedId = await insertThreat(owner, worldId, {
      name: "The Drowned Choir",
      sortOrder: 1,
      revealed: true,
    });
    await insertThreat(owner, worldId, {
      name: "The Ember Court",
      sortOrder: 2,
      revealed: false,
    });
    const stored = await owner.client.from("world_threat_gm_details").insert({
      threat_id: revealedId,
      goal: "Drown the harbour",
      when_full: "The harbour floods",
      notes: "GM eyes only",
    });
    expect(stored.error).toBeNull();

    await signInAs(player);
    let threats: WorldThreatRow[] = [];
    unsubscribes.push(
      listenToWorldThreats(
        worldId,
        (rows) => {
          threats = rows;
        },
        () => {},
        false
      )
    );

    // The first snapshot settles: a player reads the revealed threat and
    // nothing else.
    await waitFor(() => (threats.length > 0 ? threats : null));
    expect(threats.map((threat) => threat.id)).toEqual([revealedId]);
    // The row itself carries no GM details: the listener reads the
    // threat columns only, never the GM-only table.
    expect(threats[0]).not.toHaveProperty("goal");
    expect(threats[0]).not.toHaveProperty("when_full");
    expect(threats[0]).not.toHaveProperty("notes");

    // Reads are what the listener reports: row-level security gives a
    // player the revealed row and no GM details at all.
    const playerThreats = await player.client
      .from("world_threats")
      .select("id")
      .eq("world_id", worldId);
    expect(playerThreats.error).toBeNull();
    expect((playerThreats.data ?? []).map((row) => row.id)).toEqual([
      revealedId,
    ]);
    const playerDetails = await player.client
      .from("world_threat_gm_details")
      .select("threat_id")
      .eq("threat_id", revealedId);
    expect(playerDetails.error).toBeNull();
    expect(playerDetails.data ?? []).toEqual([]);

    // A threat the GM adds hidden never reaches the player, even before
    // the reconcile tick would have had a chance to fetch it.
    await insertThreat(owner, worldId, {
      name: "The Pale Auditor",
      sortOrder: 3,
      revealed: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(threats.map((threat) => threat.id)).toEqual([revealedId]);

    // Hiding the revealed threat again takes it out of the player's
    // store at once.
    const hidden = await owner.client
      .from("world_threats")
      .update({ shared_with_players: false })
      .eq("id", revealedId)
      .select("id");
    expect(hidden.error).toBeNull();
    await waitFor(() => (threats.length === 0 ? true : null), 8000);
    expect(threats).toEqual([]);

    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    await signOut();
    await signInAs(owner);
    await deleteWorld(worldId);
  });
});
