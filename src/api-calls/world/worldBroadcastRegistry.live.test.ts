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
 * other live test. Messages are matched by the row id in the
 * payload, not by event name: broadcast_changes does not put
 * the operation name on the wire event the way the key-only
 * delete sender does.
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
  // broadcast_changes puts its own message id at payload.id, so
  // the row id is record.id there; a key-only delete has no
  // record and carries the row id at payload.id itself.
  const payload = message.payload as Record<string, unknown> | null;
  const id =
    payload &&
    (((payload.record as Record<string, unknown> | undefined)?.id as
      | string
      | undefined) ??
      payload.id);
  return typeof id === "string" ? id : null;
}

function payloadField(
  message: { payload: unknown },
  field: string
): unknown {
  const payload = message.payload as Record<string, unknown> | null;
  return payload?.[field];
}

/** Wait for a topic message, dumping the topic's state on timeout. */
async function waitForMessage(
  joined: Joined,
  label: string,
  predicate: (message: Joined["messages"][number]) => boolean,
  timeoutMs = 20000
): Promise<Joined["messages"][number]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = joined.messages.find(predicate);
    if (found) return found;
    if (Date.now() >= deadline) {
      throw new Error(
        `${label} never arrived on ${joined.topic}; statuses=${JSON.stringify(
          joined.statuses
        )} messages=${JSON.stringify(joined.messages.slice(-10))}`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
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

  it("drops a random table hidden again from the player's topic at once while the GM keeps it, through the registered form", { timeout: 120000 }, async () => {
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
    await waitForMessage(
      asPlayer,
      "the shared INSERT",
      (message) => payloadId(message) === tableId
    );
    const gmMessagesBeforeHide = asGm.messages.filter(
      (message) => payloadId(message) === tableId
    ).length;

    // Hiding it again: the player gets a key-only DELETE on the
    // shared topic at once, and the GM gets a further message
    // for the row on the GM topic and keeps it.
    const hidden = await admin
      .from("world_random_tables")
      .update({ shared_with_players: false })
      .eq("id", tableId);
    expect(hidden.error).toBeNull();

    const dropped = await waitForMessage(
      asPlayer,
      "the key-only DELETE for the hidden table",
      (message) =>
        payloadId(message) === tableId &&
        payloadField(message, "operation") === "DELETE"
    );
    expect(payloadField(dropped, "record")).toBeUndefined();

    await waitForMessage(
      asGm,
      "the GM-topic message for the hidden table",
      () =>
        asGm.messages.filter((message) => payloadId(message) === tableId)
          .length > gmMessagesBeforeHide
    );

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
    await waitForMessage(
      asGm,
      "the never-shared INSERT on the GM topic",
      (message) => payloadId(message) === hiddenId
    );
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(
      asPlayer.messages.some((message) => payloadId(message) === hiddenId)
    ).toBe(false);
  });
});
