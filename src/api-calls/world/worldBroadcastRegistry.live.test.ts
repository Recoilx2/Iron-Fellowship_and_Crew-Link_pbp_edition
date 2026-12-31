import { afterEach, describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  campaignGmTopic,
  campaignSharedTopic,
} from "api-calls/realtime/sharedTopics";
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
 * The registered argument form of the world broadcast trigger
 * (#800): world_random_tables now broadcasts through
 * private.broadcast_world_change('world_random_tables',
 * 'players_see_revealed') with its registry row, not through a
 * table-name branch. Direct topic joins pin the trigger's
 * routing itself: a shared row reaches the player's shared
 * topic, hiding it again drops it there by key while the GM
 * keeps it on the GM topic, and a row never shared never
 * reaches the player. They skip without a stack, like every
 * other live test.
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

function join(client: SupabaseClient, topic: string): Joined {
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
  joined.channel.on("broadcast", { event: "*" }, (message) => {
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
  const id =
    payload &&
    (payload.id ??
      (payload.record as Record<string, unknown> | undefined)?.id);
  return typeof id === "string" ? id : null;
}

describe.skipIf(!config)("world broadcast registry against the local stack", () => {
  const cfg = config as LiveStackConfig;
  let campaignId = "";
  let worldId = "";
  let people: LivePerson[] = [];
  let gm: LivePerson;
  let player: LivePerson;
  const joined: Joined[] = [];

  const track = <T extends Joined>(value: T): T => {
    joined.push(value);
    return value;
  };

  const settle = async (value: Joined) =>
    waitFor(() => value.status(), 30000);

  afterEach(async () => {
    await Promise.all(
      joined.splice(0).map((value) => value.client.removeChannel(value.channel))
    );
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUp() {
    campaignId = randomCampaignId();
    worldId = randomCampaignId();
    gm = await createPerson(cfg, "gm");
    player = await createPerson(cfg, "player");
    people = [gm, player];
    await ensureCampaign(cfg, campaignId);
    await grantMembership(cfg, campaignId, gm.userId, "gm");
    await grantMembership(cfg, campaignId, player.userId, "player");
    const admin = adminClient(cfg);
    const world = await admin.from("worlds").insert({
      id: worldId,
      name: "Broadcast registry world",
      setting_key: "ironlands",
      owner_ids: [gm.userId],
    });
    expect(world.error).toBeNull();
    const linked = await admin
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    expect(linked.error).toBeNull();
    return admin;
  }

  it("drops a random table hidden again from the player's topic at once while the GM keeps it, through the registered form", { timeout: 90000 }, async () => {
    const admin = await setUp();
    const asPlayer = track(
      join(
        player.client,
        campaignSharedTopic(campaignId, "world_random_tables")
      )
    );
    const asGm = track(
      join(gm.client, campaignGmTopic(campaignId, "world_random_tables"))
    );
    expect(await settle(asPlayer)).toBe("SUBSCRIBED");
    expect(await settle(asGm)).toBe("SUBSCRIBED");

    const rows = [{ low: 1, high: 6, result: "Calm" }];
    const tableId = randomCampaignId();
    const inserted = await admin.from("world_random_tables").insert({
      id: tableId,
      world_id: worldId,
      name: "Weather",
      shared_with_players: true,
      die_size: 6,
      rows,
    });
    expect(inserted.error).toBeNull();

    // The shared row reaches the player's topic live.
    const seenInsert = await waitFor(
      () =>
        asPlayer.messages.find(
          (message) =>
            message.event === "INSERT" && payloadId(message) === tableId
        ) ?? null,
      8000
    );
    expect(seenInsert).not.toBeNull();

    // Hiding it again: the player gets a key-only DELETE on the
    // shared topic at once, and the GM gets the UPDATE on the GM
    // topic and keeps the row.
    const hidden = await admin
      .from("world_random_tables")
      .update({ shared_with_players: false })
      .eq("id", tableId);
    expect(hidden.error).toBeNull();

    const dropped = await waitFor(
      () =>
        asPlayer.messages.find(
          (message) =>
            message.event === "DELETE" && payloadId(message) === tableId
        ) ?? null,
      8000
    );
    expect(dropped).not.toBeNull();
    expect(
      (dropped?.payload as { record?: unknown } | null)?.record
    ).toBeUndefined();

    const gmKept = await waitFor(
      () =>
        asGm.messages.find(
          (message) =>
            message.event === "UPDATE" && payloadId(message) === tableId
        ) ?? null,
      8000
    );
    expect(gmKept).not.toBeNull();

    // A row never shared never reaches the player's topic, but
    // reaches the GM's.
    const hiddenId = randomCampaignId();
    const hiddenInsert = await admin.from("world_random_tables").insert({
      id: hiddenId,
      world_id: worldId,
      name: "Ambushes",
      shared_with_players: false,
      die_size: 6,
      rows,
    });
    expect(hiddenInsert.error).toBeNull();
    await waitFor(
      () =>
        asGm.messages.find(
          (message) =>
            message.event === "INSERT" && payloadId(message) === hiddenId
        ) ?? null,
      8000
    );
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(
      asPlayer.messages.some((message) => payloadId(message) === hiddenId)
    ).toBe(false);
  });
});
