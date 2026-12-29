import { afterEach, describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  broadcastRefreshBinding,
  broadcastRowsBinding,
  listenToRows,
} from "api-calls/realtime/listenToRows";
import { getSupabaseClient } from "config/supabase.config";
import {
  campaignGmTopic,
  campaignSharedTopic,
} from "api-calls/realtime/sharedTopics";
import { listenToTokens } from "api-calls/world/tokens/listenToTokens";
import { listenToCampaignProposals } from "api-calls/assistant/assistantProposals";
import type { Token } from "api-calls/world/tokens/_token.type";

import {
  adminClient,
  createPerson,
  deletePerson,
  ensureCampaign,
  grantMembership,
  liveStackConfig,
  randomCampaignId,
  waitFor,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

/**
 * Topic/authorization seam for spec #205/#206. Production listeners now
 * subscribe to these topics; the direct joins here pin the membership-
 * checked RLS policies and SECURITY DEFINER triggers independently of the
 * client helpers. They skip without a stack, like every other live test.
 */

const config = liveStackConfig();

interface Joined {
  topic: string;
  client: SupabaseClient;
  channel: ReturnType<SupabaseClient["channel"]>;
  statuses: string[];
  messages: Array<{ event: string; payload: unknown }>;
  status: () => string | null;
}

function join(client: SupabaseClient, topic: string, event: string): Joined {
  const joined: Joined = {
    topic,
    client,
    channel: client.channel(topic, { config: { private: true } }),
    statuses: [],
    messages: [],
    status: () =>
      joined.statuses.find((value) =>
        ["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(value)
      ) ?? null,
  };
  joined.channel.on("broadcast", { event }, (message) => {
    joined.messages.push(
      message as unknown as { event: string; payload: unknown }
    );
  });
  joined.channel.subscribe((status) => {
    joined.statuses.push(status);
  });
  return joined;
}

function payloadId(message: { payload: unknown }): string | null {
  const payload = message.payload as Record<string, unknown> | null;
  const id = payload && (payload.id ?? (payload.record as Record<string, unknown> | undefined)?.id);
  return typeof id === "string" ? id : null;
}

describe.skipIf(!config)("private broadcast topics against the local stack", () => {
  const cfg = config as LiveStackConfig;
  let campaignId = "";
  let people: LivePerson[] = [];
  let gm: LivePerson;
  let player: LivePerson;
  let outsider: LivePerson;
  const joined: Joined[] = [];

  const track = <T extends Joined>(value: T): T => {
    joined.push(value);
    return value;
  };

  const settle = async (value: Joined) => {
    const status = await waitFor(() => value.status(), 30000);
    return status;
  };

  afterEach(async () => {
    await Promise.all(
      joined.splice(0).map((value) => value.client.removeChannel(value.channel))
    );
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpRoster() {
    campaignId = randomCampaignId();
    gm = await createPerson(cfg, "gm");
    player = await createPerson(cfg, "player");
    outsider = await createPerson(cfg, "outsider");
    people = [gm, player, outsider];
    await ensureCampaign(cfg, campaignId);
    await grantMembership(cfg, campaignId, gm.userId, "gm");
    await grantMembership(cfg, campaignId, player.userId, "player");
  }

  // A world linked to the roster campaign, with a shared and a hidden
  // location, a character per person, and a shared and a hidden NPC:
  // the fixtures token routing (#337) decides between.
  async function setUpTokenWorld() {
    const admin = adminClient(cfg);
    const worldId = randomCampaignId();
    const sharedLocationId = randomCampaignId();
    const hiddenLocationId = randomCampaignId();
    const characterId = randomCampaignId();
    const secondCharacterId = randomCampaignId();
    const sharedNpcId = randomCampaignId();
    const hiddenNpcId = randomCampaignId();
    const insert = async (
      table: string,
      row: Record<string, unknown>
    ): Promise<void> => {
      const { error } = await admin.from(table).insert(row);
      expect(error).toBeNull();
    };
    await insert("worlds", {
      id: worldId,
      name: "Token broadcast world",
      setting_key: "ironlands",
      owner_ids: [gm.userId],
    });
    const linked = await admin
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    expect(linked.error).toBeNull();
    await insert("world_locations", {
      id: sharedLocationId,
      world_id: worldId,
      name: "Shared token location",
      shared_with_players: true,
    });
    await insert("world_locations", {
      id: hiddenLocationId,
      world_id: worldId,
      name: "Hidden token location",
      shared_with_players: false,
    });
    await insert("characters", {
      id: characterId,
      owner_id: player.userId,
      campaign_id: campaignId,
      name: "Token broadcast character",
    });
    await insert("characters", {
      id: secondCharacterId,
      owner_id: gm.userId,
      campaign_id: campaignId,
      name: "Second token broadcast character",
    });
    await insert("world_npcs", {
      id: sharedNpcId,
      world_id: worldId,
      name: "Shared token NPC",
      shared_with_players: true,
    });
    await insert("world_npcs", {
      id: hiddenNpcId,
      world_id: worldId,
      name: "Hidden token NPC",
      shared_with_players: false,
    });
    return {
      admin,
      worldId,
      sharedLocationId,
      hiddenLocationId,
      characterId,
      secondCharacterId,
      sharedNpcId,
      hiddenNpcId,
    };
  }

  it("lets a GM join campaign-gm but refuses a player", { timeout: 90000 }, async () => {
    await setUpRoster();
    const topic = `campaign-gm:${campaignId}:notes`;
    const asGm = track(join(gm.client, topic, "DELETE"));
    const asPlayer = track(join(player.client, topic, "DELETE"));
    expect(await settle(asGm)).toBe("SUBSCRIBED");
    expect(await settle(asPlayer)).not.toBe("SUBSCRIBED");
  });

  it("lets members join campaign-shared but refuses an outsider", { timeout: 90000 }, async () => {
    await setUpRoster();
    const topic = `campaign-shared:${campaignId}:notes`;
    const asGm = track(join(gm.client, topic, "INSERT"));
    const asPlayer = track(join(player.client, topic, "INSERT"));
    const asOutsider = track(join(outsider.client, topic, "INSERT"));
    expect(await settle(asGm)).toBe("SUBSCRIBED");
    expect(await settle(asPlayer)).toBe("SUBSCRIBED");
    expect(await settle(asOutsider)).not.toBe("SUBSCRIBED");
  });

  it("checks channel-shared against the channel roster", { timeout: 90000 }, async () => {
    await setUpRoster();
    const channelId = randomCampaignId();
    const admin = adminClient(cfg);
    const created = await admin.from("chat_channels").insert({
      id: channelId,
      campaign_id: campaignId,
      name: "Side quest",
      kind: "IC",
      visibility: "private",
    });
    expect(created.error).toBeNull();
    const roster = await admin
      .from("chat_channel_members")
      .insert({ channel_id: channelId, user_id: player.userId });
    expect(roster.error).toBeNull();

    const topic = `channel-shared:${channelId}`;
    const asPlayer = track(join(player.client, topic, "INSERT"));
    const asOutsider = track(join(outsider.client, topic, "INSERT"));
    // A campaign GM may read a private channel without sitting on its roster.
    const asGm = track(join(gm.client, topic, "INSERT"));
    expect(await settle(asPlayer)).toBe("SUBSCRIBED");
    expect(await settle(asGm)).toBe("SUBSCRIBED");
    expect(await settle(asOutsider)).not.toBe("SUBSCRIBED");
  });

  it("refuses channel-shared when the campaign membership is gone but the roster row is stale", { timeout: 90000 }, async () => {
    await setUpRoster();
    const channelId = randomCampaignId();
    const admin = adminClient(cfg);
    const created = await admin.from("chat_channels").insert({
      id: channelId,
      campaign_id: campaignId,
      name: "Side quest",
      kind: "IC",
      visibility: "private",
    });
    expect(created.error).toBeNull();

    // Losing campaign membership clears channel roster rows through
    // chat_channel_members_clear_on_campaign_leave, so create the stale row
    // AFTER the revoke, with the service role (the table has no INSERT
    // policy and no FK to campaign_members). That isolates the real gate:
    // is_channel_member is true, but can_read_channel must still be false.
    const revoked = await admin
      .from("campaign_members")
      .delete()
      .eq("campaign_id", campaignId)
      .eq("user_id", player.userId);
    expect(revoked.error).toBeNull();
    const gone = await admin
      .from("campaign_members")
      .select("user_id")
      .eq("campaign_id", campaignId)
      .eq("user_id", player.userId);
    expect(gone.data ?? []).toHaveLength(0);

    const roster = await admin
      .from("chat_channel_members")
      .insert({ channel_id: channelId, user_id: player.userId });
    expect(roster.error).toBeNull();
    const stale = await admin
      .from("chat_channel_members")
      .select("user_id")
      .eq("channel_id", channelId)
      .eq("user_id", player.userId);
    expect(stale.data ?? []).toHaveLength(1);

    const topic = `channel-shared:${channelId}`;
    const asFormerMember = track(join(player.client, topic, "INSERT"));
    const asGm = track(join(gm.client, topic, "INSERT"));
    expect(await settle(asGm)).toBe("SUBSCRIBED");
    expect(await settle(asFormerMember)).not.toBe("SUBSCRIBED");
  });

  it("keeps a GM-only DELETE on the GM topic", { timeout: 90000 }, async () => {
    await setUpRoster();
    const shared = track(
      join(player.client, `campaign-shared:${campaignId}:notes`, "DELETE")
    );
    const gmTopic = track(
      join(gm.client, `campaign-gm:${campaignId}:notes`, "DELETE")
    );
    expect(await settle(shared)).toBe("SUBSCRIBED");
    expect(await settle(gmTopic)).toBe("SUBSCRIBED");

    const noteId = randomCampaignId();
    const admin = adminClient(cfg);
    const inserted = await admin.from("campaign_notes").insert({
      id: noteId,
      campaign_id: campaignId,
      title: "Hidden",
      shared: false,
    });
    expect(inserted.error).toBeNull();
    const deleted = await admin
      .from("campaign_notes")
      .delete()
      .eq("id", noteId);
    expect(deleted.error).toBeNull();

    const seen = await waitFor(
      () => gmTopic.messages.find((message) => payloadId(message) === noteId) ?? null
    );
    expect(seen?.event).toBe("DELETE");
    expect(shared.messages.some((message) => payloadId(message) === noteId)).toBe(
      false
    );
  });

  it("refreshes a production listener when access is revoked", { timeout: 90000 }, async () => {
    await setUpRoster();
    const admin = adminClient(cfg);
    const noteId = randomCampaignId();
    const inserted = await admin.from("campaign_notes").insert({
      id: noteId,
      campaign_id: campaignId,
      title: "Visible",
      shared: true,
    });
    expect(inserted.error).toBeNull();

    const seen: string[][] = [];
    let fetches = 0;
    // Drive listenToRows itself: a direct channel join would not catch a
    // mismatch between the canonical topic the SQL publishes to and the
    // topic the production helper subscribes to.
    const stop = listenToRows<{ id: string }>({
      client: player.client,
      channelName: "campaign-notes:refresh",
      bindings: [
        broadcastRefreshBinding({
          topic: campaignSharedTopic(campaignId, "notes"),
        }),
      ],
      fetchRows: async () => {
        fetches += 1;
        const { data, error } = await player.client
          .from("campaign_notes")
          .select("id")
          .eq("campaign_id", campaignId);
        if (error) throw error;
        return (data ?? []) as Array<{ id: string }>;
      },
      getKey: (row) => row.id,
      onRows: (rows) => seen.push(rows.map((row) => row.id)),
    });
    try {
      await waitFor(() => (seen.at(-1)?.includes(noteId) ? seen : null));
      const fetchesBefore = fetches;
      const revoked = await admin
        .from("campaign_members")
        .delete()
        .eq("campaign_id", campaignId)
        .eq("user_id", player.userId);
      expect(revoked.error).toBeNull();

      // The refresh is delivered on the canonical topic and the listener
      // re-reads through RLS well before the 10 s reconcile tick.
      await waitFor(() => (seen.at(-1)?.length === 0 ? seen : null), 6000);
      expect(fetches).toBeGreaterThan(fetchesBefore);
    } finally {
      stop();
    }
  });

  it("never streams a GM-only row id to a player listener", { timeout: 90000 }, async () => {
    await setUpRoster();
    const admin = adminClient(cfg);
    const hiddenId = randomCampaignId();
    const inserted = await admin.from("campaign_notes").insert({
      id: hiddenId,
      campaign_id: campaignId,
      title: "GM secret",
      shared: false,
    });
    expect(inserted.error).toBeNull();

    const playerSeen: Array<Array<{ id: string }>> = [];
    const gmSeen: Array<Array<{ id: string }>> = [];
    const fetchNotes = (client: SupabaseClient) => async () => {
      const { data, error } = await client
        .from("campaign_notes")
        .select("id, campaign_id, title, shared, sort_order, kind, created_by, created_at, updated_at")
        .eq("campaign_id", campaignId);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string }>;
    };
    interface NoteRow {
      id: string;
    }
    const stops = [
      listenToRows<NoteRow>({
        client: player.client,
        channelName: "campaign-notes:player",
        bindings: [
          broadcastRowsBinding<NoteRow>({
            topic: campaignSharedTopic(campaignId, "notes"),
            table: "campaign_notes",
            getKey: (row) => row.id,
          }),
        ],
        fetchRows: fetchNotes(player.client),
        getKey: (row) => row.id,
        onRows: (rows) => playerSeen.push(rows),
      }),
      listenToRows<NoteRow>({
        client: gm.client,
        channelName: "campaign-notes:gm",
        bindings: [
          broadcastRowsBinding<NoteRow>({
            topic: campaignGmTopic(campaignId, "notes"),
            table: "campaign_notes",
            getKey: (row) => row.id,
          }),
        ],
        fetchRows: fetchNotes(gm.client),
        getKey: (row) => row.id,
        onRows: (rows) => gmSeen.push(rows),
      }),
    ];

    try {
      await waitFor(() => (gmSeen.at(-1)?.some((row) => row.id === hiddenId) ? gmSeen : null));
      expect(playerSeen.at(-1)?.some((row) => row.id === hiddenId)).toBe(false);

      const deleted = await admin.from("campaign_notes").delete().eq("id", hiddenId);
      expect(deleted.error).toBeNull();
      await waitFor(() =>
        gmSeen.at(-1)?.some((row) => row.id === hiddenId) ? null : gmSeen
      );
      // The GM-only id never reaches the player's rows, as an upsert or a
      // delete: even the key stays on campaign-gm:* (#104 caveat a).
      expect(
        playerSeen.some((snapshot) => snapshot.some((row) => row.id === hiddenId))
      ).toBe(false);
    } finally {
      stops.forEach((stop) => stop());
    }
  });

  it("empties an open player listener within seconds of access revocation", { timeout: 90000 }, async () => {
    await setUpRoster();
    const admin = adminClient(cfg);
    const noteId = randomCampaignId();
    const inserted = await admin.from("campaign_notes").insert({
      id: noteId,
      campaign_id: campaignId,
      title: "Shared",
      shared: true,
    });
    expect(inserted.error).toBeNull();

    const seen: Array<Array<{ id: string }>> = [];
    const stop = listenToRows<{ id: string }>({
      client: player.client,
      channelName: "campaign-notes:revoke",
      bindings: [
        broadcastRowsBinding<{ id: string }>({
          topic: campaignSharedTopic(campaignId, "notes"),
          table: "campaign_notes",
          getKey: (row) => row.id,
        }),
      ],
      fetchRows: async () => {
        const { data, error } = await player.client
          .from("campaign_notes")
          .select("id, campaign_id, title, shared, sort_order, kind, created_by, created_at, updated_at")
          .eq("campaign_id", campaignId);
        if (error) throw error;
        return (data ?? []) as Array<{ id: string }>;
      },
      getKey: (row) => row.id,
      onRows: (rows) => seen.push(rows),
    });
    try {
      await waitFor(() => (seen.at(-1)?.some((row) => row.id === noteId) ? seen : null));
      const started = Date.now();
      const revoked = await admin
        .from("campaign_members")
        .delete()
        .eq("campaign_id", campaignId)
        .eq("user_id", player.userId);
      expect(revoked.error).toBeNull();

      // The membership trigger's refresh arrives in seconds. A 6 s bound
      // still fails if this relies on the 10 s reconcile tick alone.
      await waitFor(() => (seen.at(-1)?.length === 0 ? seen : null), 6000);
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      stop();
    }
  });

  it("routes a token change to the shared topic only when the token is readable, and to the GM topic otherwise", { timeout: 90000 }, async () => {
    await setUpRoster();
    const fx = await setUpTokenWorld();
    const sharedByPlayer = track(
      join(player.client, campaignSharedTopic(campaignId, "locations"), "*")
    );
    const sharedByGm = track(
      join(gm.client, campaignSharedTopic(campaignId, "locations"), "*")
    );
    const gmByGm = track(
      join(gm.client, campaignGmTopic(campaignId, "locations"), "*")
    );
    expect(await settle(sharedByPlayer)).toBe("SUBSCRIBED");
    expect(await settle(sharedByGm)).toBe("SUBSCRIBED");
    expect(await settle(gmByGm)).toBe("SUBSCRIBED");

    // Token changes publish as refresh signals carrying the token id
    // (the production listener is refresh-only and re-reads through
    // RLS); full-record broadcasts never arrived timely in this
    // stack across three publish mechanisms (#337 ladder). The two
    // controls below are diagnostic legs of the same run: a client
    // broadcast on the shared topic, and a database INSERT broadcast
    // for a world location on the same topic. They are recorded in
    // the dump thrown if the token leg times out; the assertions
    // below pin the token routing itself.
    const isRefreshFor = (
      message: { event: string; payload: unknown },
      tokenId: string
    ): boolean =>
      payloadId(message) === tokenId &&
      (message.event === "refresh" ||
        (message.payload as { kind?: unknown } | null)?.kind === "refresh");
    const waitUpTo = async <T,>(
      observe: () => T | null,
      timeoutMs = 10_000
    ): Promise<T | null> => {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const value = observe();
        if (value) return value;
        if (Date.now() >= until) return null;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    const refreshCount = (joined: Joined, tokenId: string): number =>
      joined.messages.filter((message) => isRefreshFor(message, tokenId))
        .length;

    const controlId = randomCampaignId();
    void sharedByGm.channel.send({
      type: "broadcast",
      event: "INSERT",
      payload: {
        operation: "INSERT",
        table: "tokens",
        schema: "public",
        record: { id: controlId },
        old_record: null,
      },
    });
    const clientControl = await waitUpTo(
      () =>
        sharedByPlayer.messages.find(
          (message) => payloadId(message) === controlId
        ) ?? null,
      5000
    );
    const controlLocationId = randomCampaignId();
    const controlInsert = await fx.admin.from("world_locations").insert({
      id: controlLocationId,
      world_id: fx.worldId,
      name: "Token routing control location",
      shared_with_players: true,
    });
    expect(controlInsert.error).toBeNull();
    const dbControl = await waitUpTo(
      () =>
        sharedByPlayer.messages.find(
          (message) => payloadId(message) === controlLocationId
        ) ?? null,
      5000
    );
    const controls = {
      clientInsertBroadcast: Boolean(clientControl),
      dbLocationInsertBroadcast: Boolean(dbControl),
    };
    const dumpState = async (tokenId: string): Promise<string> => {
      const { data } = await player.client
        .from("tokens")
        .select("*")
        .eq("id", tokenId);
      return JSON.stringify({
        controls,
        playerShared: sharedByPlayer.messages,
        gmShared: sharedByGm.messages,
        gmTopic: gmByGm.messages,
        playerRestToken: data ?? [],
      });
    };

    const insertToken = async (
      row: Record<string, unknown>
    ): Promise<string> => {
      const id = randomCampaignId();
      const { error } = await fx.admin.from("tokens").insert({ id, ...row });
      expect(error).toBeNull();
      return id;
    };

    // A character token on a shared location is readable by players:
    // placed, moved and removed refresh the shared topic, never the
    // GM one.
    const sharedTokenId = await insertToken({
      campaign_id: campaignId,
      location_id: fx.sharedLocationId,
      kind: "character",
      character_id: fx.characterId,
      cell_row: 0,
      cell_col: 0,
    });
    const placed = await waitUpTo(
      () =>
        sharedByPlayer.messages.find((message) =>
          isRefreshFor(message, sharedTokenId)
        ) ?? null
    );
    if (!placed) {
      throw new Error(
        `token refresh never reached the shared topic; dump: ${await dumpState(sharedTokenId)}`
      );
    }
    expect(placed.event).toBe("refresh");
    await waitFor(
      () =>
        sharedByGm.messages.find((message) =>
          isRefreshFor(message, sharedTokenId)
        ) ?? null
    );

    // A token on a hidden location reaches GMs only: its refresh is
    // on the GM topic and neither shared join ever sees its id.
    const hiddenLocationTokenId = await insertToken({
      campaign_id: campaignId,
      location_id: fx.hiddenLocationId,
      kind: "character",
      character_id: fx.secondCharacterId,
      cell_row: 1,
      cell_col: 1,
    });
    await waitFor(
      () =>
        gmByGm.messages.find((message) =>
          isRefreshFor(message, hiddenLocationTokenId)
        ) ?? null
    );
    expect(
      sharedByPlayer.messages.some(
        (message) => payloadId(message) === hiddenLocationTokenId
      )
    ).toBe(false);
    expect(
      sharedByGm.messages.some(
        (message) => payloadId(message) === hiddenLocationTokenId
      )
    ).toBe(false);

    // An NPC token on a shared location whose NPC is hidden is hidden
    // too: GM topic only, exactly like the hidden location.
    const hiddenNpcTokenId = await insertToken({
      campaign_id: campaignId,
      location_id: fx.sharedLocationId,
      kind: "npc",
      npc_id: fx.hiddenNpcId,
      cell_row: 2,
      cell_col: 2,
    });
    await waitFor(
      () =>
        gmByGm.messages.find((message) =>
          isRefreshFor(message, hiddenNpcTokenId)
        ) ?? null
    );
    expect(
      sharedByPlayer.messages.some(
        (message) => payloadId(message) === hiddenNpcTokenId
      )
    ).toBe(false);

    // Moving the readable token refreshes the shared topic again.
    const refreshesBeforeMove = refreshCount(sharedByPlayer, sharedTokenId);
    const moved = await fx.admin
      .from("tokens")
      .update({ cell_row: 3, cell_col: 4 })
      .eq("id", sharedTokenId);
    expect(moved.error).toBeNull();
    await waitFor(() =>
      refreshCount(sharedByPlayer, sharedTokenId) > refreshesBeforeMove
        ? sharedByPlayer.messages
        : null
    );
    // The GM topic never carried the readable token.
    expect(
      gmByGm.messages.some(
        (message) => payloadId(message) === sharedTokenId
      )
    ).toBe(false);

    // Removing it refreshes the shared topic once more.
    const refreshesBeforeDelete = refreshCount(
      sharedByPlayer,
      sharedTokenId
    );
    const removed = await fx.admin
      .from("tokens")
      .delete()
      .eq("id", sharedTokenId);
    expect(removed.error).toBeNull();
    await waitFor(() =>
      refreshCount(sharedByPlayer, sharedTokenId) > refreshesBeforeDelete
        ? sharedByPlayer.messages
        : null
    );

    await fx.admin
      .from("world_locations")
      .delete()
      .eq("id", controlLocationId);
  });

  it("empties a listening player's tokens within seconds when sharing or membership ends, and restores them when sharing returns", { timeout: 90000 }, async () => {
    await setUpRoster();
    const fx = await setUpTokenWorld();
    const characterTokenId = randomCampaignId();
    const npcTokenId = randomCampaignId();
    const tokenRows: Array<Record<string, unknown>> = [
      {
        id: characterTokenId,
        campaign_id: campaignId,
        location_id: fx.sharedLocationId,
        kind: "character",
        character_id: fx.characterId,
        cell_row: 0,
        cell_col: 0,
      },
      {
        id: npcTokenId,
        campaign_id: campaignId,
        location_id: fx.sharedLocationId,
        kind: "npc",
        npc_id: fx.sharedNpcId,
        cell_row: 1,
        cell_col: 1,
      },
    ];
    for (const row of tokenRows) {
      const { error } = await fx.admin.from("tokens").insert(row);
      expect(error).toBeNull();
    }

    const seen: Array<Array<Token>> = [];
    // Drive the production token listener itself, signed in as the
    // player through the data-layer singleton it reads: a regression
    // in its refresh-only binding or location filter fails here, not
    // just in a copy of its shape.
    const { error: signInError } =
      await getSupabaseClient().auth.signInWithPassword({
        email: player.email,
        password: player.password,
      });
    expect(signInError).toBeNull();
    const stop = listenToTokens(
      campaignId,
      fx.sharedLocationId,
      (tokens) => seen.push(tokens),
      () => {},
      false
    );
    try {
      const hasBoth = () =>
        seen.at(-1)?.some((row) => row.id === characterTokenId) &&
        seen.at(-1)?.some((row) => row.id === npcTokenId)
          ? seen
          : null;
      await waitFor(hasBoth);

      // Unsharing the location drops every token on it, in seconds:
      // a 6 s bound fails if this relies on the 10 s reconcile tick.
      const unsharedAt = Date.now();
      const unshared = await fx.admin
        .from("world_locations")
        .update({ shared_with_players: false })
        .eq("id", fx.sharedLocationId);
      expect(unshared.error).toBeNull();
      await waitFor(() => (seen.at(-1)?.length === 0 ? seen : null), 6000);
      expect(Date.now() - unsharedAt).toBeLessThan(10_000);

      // Sharing it again brings the tokens back without a reload.
      const reshared = await fx.admin
        .from("world_locations")
        .update({ shared_with_players: true })
        .eq("id", fx.sharedLocationId);
      expect(reshared.error).toBeNull();
      await waitFor(hasBoth, 6000);

      // Unsharing the NPC drops only that NPC's token; the character
      // token on the same shared location stays.
      const npcUnshared = await fx.admin
        .from("world_npcs")
        .update({ shared_with_players: false })
        .eq("id", fx.sharedNpcId);
      expect(npcUnshared.error).toBeNull();
      await waitFor(
        () =>
          seen.at(-1)?.some((row) => row.id === characterTokenId) &&
          !seen.at(-1)?.some((row) => row.id === npcTokenId)
            ? seen
            : null,
        6000
      );

      // Losing campaign membership empties the listener alike.
      const revoked = await fx.admin
        .from("campaign_members")
        .delete()
        .eq("campaign_id", campaignId)
        .eq("user_id", player.userId);
      expect(revoked.error).toBeNull();
      await waitFor(() => (seen.at(-1)?.length === 0 ? seen : null), 6000);
    } finally {
      stop();
      await getSupabaseClient()
        .auth.signOut()
        .catch(() => {});
    }
  });

  it("publishes no assistant row content to a co-GM, and the owner's listener still refreshes (#1233)", { timeout: 90000 }, async () => {
    await setUpRoster();
    const coGm = await createPerson(cfg, "cogm");
    people.push(coGm);
    await grantMembership(cfg, campaignId, coGm.userId, "gm");

    // The co-GM may join the campaign's assistant topic (any campaign
    // GM may), so whatever the trigger publishes there reaches them.
    const coGmJoined = track(
      join(coGm.client, campaignGmTopic(campaignId, "assistant"), "*")
    );
    expect(await settle(coGmJoined)).toBe("SUBSCRIBED");

    // The owning GM's production proposals listener, signed in as
    // that GM through the data-layer singleton it reads.
    const { error: signInError } =
      await getSupabaseClient().auth.signInWithPassword({
        email: gm.email,
        password: gm.password,
      });
    expect(signInError).toBeNull();
    const seenProposals: string[][] = [];
    const stop = listenToCampaignProposals(
      campaignId,
      {
        onProposals: (proposals) =>
          seenProposals.push(proposals.map((proposal) => proposal.id)),
        onLoaded: () => {},
      },
      () => {}
    );
    try {
      await waitFor(() => (seenProposals.length > 0 ? seenProposals : null));

      const admin = adminClient(cfg);
      const conversationId = randomCampaignId();
      const messageId = randomCampaignId();
      const proposalId = randomCampaignId();
      const secretTitle = "Co-GM must never see this title";
      const secretContent = "Co-GM must never see this chat text";
      const secretNpc = "Co-GM must never see this NPC";
      const insert = async (
        table: string,
        row: Record<string, unknown>
      ): Promise<void> => {
        const { error } = await admin.from(table).insert(row);
        expect(error).toBeNull();
      };
      await insert("assistant_conversations", {
        id: conversationId,
        campaign_id: campaignId,
        owner_id: gm.userId,
        title: secretTitle,
      });
      await insert("assistant_messages", {
        id: messageId,
        conversation_id: conversationId,
        role: "assistant",
        content: secretContent,
      });
      await insert("assistant_proposals", {
        id: proposalId,
        message_id: messageId,
        kind: "npc",
        proposal: { kind: "npc", name: secretNpc, voice: "Low." },
        state: "pending",
      });

      // The owner's own listener still refreshes live and re-reads
      // the proposal through the access rules.
      await waitFor(() =>
        seenProposals.at(-1)?.includes(proposalId) ? seenProposals : null
      );

      // The co-GM received the refresh signal (the publish happened)
      // but no row content at all: no text, no proposal, not even an
      // id. On the old trigger this leg carried the full rows.
      await waitFor(() =>
        coGmJoined.messages.some((message) => message.event === "refresh")
          ? coGmJoined.messages
          : null
      );
      const received = JSON.stringify(coGmJoined.messages);
      expect(received).not.toContain(secretTitle);
      expect(received).not.toContain(secretContent);
      expect(received).not.toContain(secretNpc);
      expect(received).not.toContain(conversationId);
      expect(received).not.toContain(messageId);
      expect(received).not.toContain(proposalId);
    } finally {
      stop();
      await getSupabaseClient()
        .auth.signOut()
        .catch(() => {});
    }
  });
});
