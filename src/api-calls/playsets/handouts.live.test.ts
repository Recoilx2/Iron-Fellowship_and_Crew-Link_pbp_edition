import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

const sha256Hex = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

// The copy-id derivation (#649), recomputed independently of Postgres:
// the first 128 bits of the SHA-256 of `${world}:${kind}:${oldId}`.
const sha256CopyId = (worldId: string, kind: string, oldId: string) => {
  const hex = createHash("sha256")
    .update(`${worldId}:${kind}:${oldId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

interface HandoutInsert {
  playset_id: string;
  title: string;
  text?: string;
  picture_id?: string | null;
  shared_with_players?: boolean;
  sort_order?: number;
}

/** A picture library record inside one playset's folder, named by its digest. */
async function insertPictureAs(
  person: LivePerson,
  playsetId: string,
  label: string
): Promise<string> {
  const digest = sha256Hex(label);
  const { data, error } = await person.client
    .from("playset_pictures")
    .insert({
      playset_id: playsetId,
      storage_name: `playsets/${playsetId}/${digest}.png`,
      preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
      digest,
      original_file_name: "abbot-letter.png",
      package_path: "pictures/abbot-letter.png",
      mime_type: "image/png",
      size_bytes: 12345,
      width: 800,
      height: 600,
      caption: "The abbot's letter",
      tags: ["letter"],
      kind: "handout",
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error("picture insert returned no row");
  return (data as { id: string }).id;
}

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

async function settle(joined: Joined): Promise<string | null> {
  const deadline = Date.now() + 30000;
  for (;;) {
    const status = joined.status();
    if (status !== null) return status;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Seam under test: the handout tables (#816) through the data API as
// signed-in people -- the adventure creator writing handouts with
// text, a picture or both (neither refused, nobody else writes), the
// start copy into a new campaign world (deterministic handout ids,
// pictures remapped to their copies, a picture from elsewhere
// dropped), and the world rules plus live broadcast (world GMs read
// and write every row, players only revealed ones, and a handout
// hidden again leaves the player's topic at once by key). They skip
// without a stack, like every other live test. The client binding
// for the handouts family comes with a later ticket, so the live
// half joins the canonical topics directly.
describe.skipIf(!config)("handouts end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];
  const joinedChannels: Joined[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  const trackJoin = (value: Joined) => {
    joinedChannels.push(value);
    return value;
  };

  afterEach(async () => {
    await Promise.all(
      joinedChannels
        .splice(0)
        .map((value) => value.client.removeChannel(value.channel))
    );
    await signSingletonOut().catch(() => {});
    if (worldIds.length > 0) {
      await adminClient(cfg).from("worlds").delete().in("id", worldIds);
      worldIds = [];
    }
    if (campaignIds.length > 0) {
      await adminClient(cfg)
        .from("campaigns")
        .delete()
        .in("id", campaignIds);
      campaignIds = [];
    }
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  /** Inserts one handout as the person; a refusal fails the test. */
  async function insertHandoutAs(
    person: LivePerson,
    row: HandoutInsert
  ): Promise<string> {
    const { data, error } = await person.client
      .from("playset_handouts")
      .insert(row)
      .select("id")
      .single();
    expect(error).toBeNull();
    if (!data) throw new Error("handout insert returned no row");
    return (data as { id: string }).id;
  }

  it("lets the creator add text-only, picture-only and combined handouts hidden by default, refuses one with neither, and lets nobody else write", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Handouts Playset",
      playsetIds
    );
    const pictureId = await insertPictureAs(
      creator,
      playsetId,
      "abbot-letter"
    );

    // Text only, picture only and both -- all starting hidden.
    const textOnly = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
      sort_order: 10,
    });
    const pictureOnly = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "The abbot's letter",
      text: "",
      picture_id: pictureId,
      sort_order: 20,
    });
    const both = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "Wanted poster",
      text: "Alive, if anyone can manage it.",
      picture_id: pictureId,
      sort_order: 30,
    });
    const created = await creator.client
      .from("playset_handouts")
      .select(
        "id, title, text, picture_id, shared_with_players, sort_order"
      )
      .eq("playset_id", playsetId)
      .order("sort_order", { ascending: true });
    expect(created.error).toBeNull();
    expect(created.data).toEqual([
      {
        id: textOnly,
        title: "A letter from the abbot",
        text: "Do not ring the bell.",
        picture_id: null,
        shared_with_players: false,
        sort_order: 10,
      },
      {
        id: pictureOnly,
        title: "The abbot's letter",
        text: "",
        picture_id: pictureId,
        shared_with_players: false,
        sort_order: 20,
      },
      {
        id: both,
        title: "Wanted poster",
        text: "Alive, if anyone can manage it.",
        picture_id: pictureId,
        shared_with_players: false,
        sort_order: 30,
      },
    ]);

    // Neither text nor a picture is refused as a shape violation.
    const neither = await creator.client
      .from("playset_handouts")
      .insert({ playset_id: playsetId, title: "Empty", text: "" })
      .select("id");
    expect(neither.error).not.toBeNull();
    expect(neither.error?.code).toBe("23514");
    expect(neither.data ?? []).toEqual([]);
    // Whitespace-only text renders as nothing, so it is neither too.
    const blank = await creator.client
      .from("playset_handouts")
      .insert({ playset_id: playsetId, title: "Blank", text: "   " })
      .select("id");
    expect(blank.error).not.toBeNull();
    expect(blank.error?.code).toBe("23514");
    expect(blank.data ?? []).toEqual([]);

    // A stranger reads nothing and writes nothing: the insert is
    // refused by the creator-only rule, and update/delete match no
    // rows.
    const strangerReads = await stranger.client
      .from("playset_handouts")
      .select("id")
      .eq("playset_id", playsetId);
    expect(strangerReads.error).toBeNull();
    expect(strangerReads.data ?? []).toEqual([]);
    const strangerInsert = await stranger.client
      .from("playset_handouts")
      .insert({
        playset_id: playsetId,
        title: "Stranger handout",
        text: "Not mine to add.",
      })
      .select("id");
    expect(strangerInsert.error).not.toBeNull();
    expect(strangerInsert.data ?? []).toEqual([]);
    const strangerUpdate = await stranger.client
      .from("playset_handouts")
      .update({ title: "Renamed by a stranger" })
      .eq("id", textOnly)
      .select("id");
    expect(strangerUpdate.error).toBeNull();
    expect(strangerUpdate.data ?? []).toEqual([]);
    const strangerDelete = await stranger.client
      .from("playset_handouts")
      .delete()
      .eq("id", textOnly)
      .select("id");
    expect(strangerDelete.error).toBeNull();
    expect(strangerDelete.data ?? []).toEqual([]);
    const stillThere = await creator.client
      .from("playset_handouts")
      .select("id")
      .eq("id", textOnly);
    expect(stillThere.data ?? []).toHaveLength(1);

    // The picture the picture-only handout points at cannot be
    // deleted from under it: nulling its reference would leave that
    // handout with neither text nor a picture, so the delete is
    // refused and the picture record stays.
    const deletePicture = await creator.client
      .from("playset_pictures")
      .delete()
      .eq("id", pictureId)
      .select("id");
    expect(deletePicture.error).not.toBeNull();
    const pictureStillThere = await creator.client
      .from("playset_pictures")
      .select("id")
      .eq("id", pictureId);
    expect(pictureStillThere.data ?? []).toHaveLength(1);
  });

  it("copies handouts at start with deterministic ids and remapped pictures, drops a foreign picture, and lets world GMs write every row while players read only revealed ones", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Copy Handouts Playset",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Elsewhere Playset",
      playsetIds
    );
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);
    const pictureId = await insertPictureAs(creator, playsetId, "letter-pic");
    const foreignPictureId = await insertPictureAs(
      creator,
      otherPlaysetId,
      "foreign-letter-pic"
    );

    const revealed = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
      picture_id: pictureId,
      shared_with_players: true,
      sort_order: 10,
    });
    const hiddenText = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "A note in the margin",
      text: "The bell tolls at low tide.",
      sort_order: 20,
    });
    const foreign = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "A borrowed picture",
      text: "This picture belongs elsewhere.",
      picture_id: foreignPictureId,
      sort_order: 30,
    });
    const foreignOnly = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "Only a borrowed picture",
      text: "",
      picture_id: foreignPictureId,
      sort_order: 40,
    });
    const pictureOnly = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "The abbot's letter",
      text: "",
      picture_id: pictureId,
      sort_order: 50,
    });

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Handouts Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");

    // The GM who started the campaign is a world GM: revealed and
    // hidden handouts both copied, hidden ones included.
    const revealedCopyId = sha256CopyId(started.worldId, "handout", revealed);
    const hiddenCopyId = sha256CopyId(started.worldId, "handout", hiddenText);
    const foreignCopyId = sha256CopyId(started.worldId, "handout", foreign);
    const foreignOnlyCopyId = sha256CopyId(
      started.worldId,
      "handout",
      foreignOnly
    );
    const pictureOnlyCopyId = sha256CopyId(
      started.worldId,
      "handout",
      pictureOnly
    );
    const pictureCopyId = sha256CopyId(started.worldId, "picture", pictureId);
    const copies = await readAsAdmin(
      cfg,
      "world_handouts",
      "world_id",
      started.worldId
    );
    const byId = new Map(copies.map((row) => [row.id, row]));
    expect(byId.get(revealedCopyId)).toMatchObject({
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
      picture_id: pictureCopyId,
      shared_with_players: true,
      sort_order: 10,
    });
    expect(byId.get(hiddenCopyId)).toMatchObject({
      title: "A note in the margin",
      text: "The bell tolls at low tide.",
      picture_id: null,
      shared_with_players: false,
      sort_order: 20,
    });
    // A picture from elsewhere drops out; the handout keeps its text.
    expect(byId.get(foreignCopyId)).toMatchObject({
      title: "A borrowed picture",
      text: "This picture belongs elsewhere.",
      picture_id: null,
    });
    // A picture-only handout whose only picture is from elsewhere has
    // nothing left to copy, so it does not start a broken row.
    expect(byId.has(foreignOnlyCopyId)).toBe(false);
    // A picture-only handout with this adventure's own picture copies
    // with the picture remapped, text empty as written.
    expect(byId.get(pictureOnlyCopyId)).toMatchObject({
      title: "The abbot's letter",
      text: "",
      picture_id: pictureCopyId,
      shared_with_players: false,
      sort_order: 50,
    });
    expect(copies).toHaveLength(4);

    // The GM reads and writes every row: update, insert and delete
    // all land directly.
    const renamed = await gm.client
      .from("world_handouts")
      .update({ title: "A letter, annotated" })
      .eq("id", hiddenCopyId)
      .select("id, title")
      .single();
    expect(renamed.error).toBeNull();
    expect(renamed.data).toMatchObject({ title: "A letter, annotated" });
    const gmMade = await gm.client
      .from("world_handouts")
      .insert({
        world_id: started.worldId,
        title: "Made in play",
        text: "The GM hands this over at the table.",
      })
      .select("id, shared_with_players")
      .single();
    expect(gmMade.error).toBeNull();
    expect(gmMade.data?.shared_with_players).toBe(false);
    // Even a world GM cannot make a handout with neither text nor a
    // picture: the same content check holds on the world side.
    const gmEmpty = await gm.client
      .from("world_handouts")
      .insert({
        world_id: started.worldId,
        title: "Empty",
        text: "   ",
      })
      .select("id");
    expect(gmEmpty.error).not.toBeNull();
    expect(gmEmpty.error?.code).toBe("23514");
    expect(gmEmpty.data ?? []).toEqual([]);
    const gmDeleted = await gm.client
      .from("world_handouts")
      .delete()
      .eq("id", foreignCopyId)
      .select("id");
    expect(gmDeleted.error).toBeNull();
    expect(gmDeleted.data).toEqual([{ id: foreignCopyId }]);

    // The player reads only the revealed copy; the outsider none.
    const playerReads = await player.client
      .from("world_handouts")
      .select("id")
      .eq("world_id", started.worldId);
    expect(playerReads.error).toBeNull();
    expect(playerReads.data).toEqual([{ id: revealedCopyId }]);
    const outsiderReads = await outsider.client
      .from("world_handouts")
      .select("id")
      .eq("world_id", started.worldId);
    expect(outsiderReads.error).toBeNull();
    expect(outsiderReads.data ?? []).toEqual([]);

    // The player cannot write, through insert, update or delete
    // alike, and the revealed row is unchanged afterwards.
    const playerInsert = await player.client
      .from("world_handouts")
      .insert({
        world_id: started.worldId,
        title: "Player-made",
        text: "Players do not write handouts.",
      })
      .select("id");
    expect(playerInsert.error).not.toBeNull();
    expect(playerInsert.data ?? []).toEqual([]);
    const playerUpdate = await player.client
      .from("world_handouts")
      .update({ title: "Player rename" })
      .eq("id", revealedCopyId)
      .select("id");
    expect(playerUpdate.error).toBeNull();
    expect(playerUpdate.data ?? []).toEqual([]);
    const playerDelete = await player.client
      .from("world_handouts")
      .delete()
      .eq("id", revealedCopyId)
      .select("id");
    expect(playerDelete.error).toBeNull();
    expect(playerDelete.data ?? []).toEqual([]);
    const unchanged = await gm.client
      .from("world_handouts")
      .select("id, title")
      .eq("id", revealedCopyId)
      .single();
    expect(unchanged.error).toBeNull();
    expect(unchanged.data?.title).toBe("A letter from the abbot");
  });

  it("broadcasts revealed rows to players and every row to GMs, dropping a handout hidden again from players at once", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Live Handouts Playset",
      playsetIds
    );
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);
    const revealed = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
      shared_with_players: true,
      sort_order: 10,
    });

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Live Handouts Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");
    const revealedCopyId = sha256CopyId(started.worldId, "handout", revealed);

    const asPlayer = trackJoin(
      join(player.client, `campaign-shared:${started.campaignId}:handouts`)
    );
    const asGm = trackJoin(
      join(gm.client, `campaign-gm:${started.campaignId}:handouts`)
    );
    expect(await settle(asPlayer)).toBe("SUBSCRIBED");
    expect(await settle(asGm)).toBe("SUBSCRIBED");

    // Hiding the revealed handout again: the player gets a key-only
    // DELETE on the shared topic at once, while the GM keeps the row
    // on the GM topic.
    const hidden = await gm.client
      .from("world_handouts")
      .update({ shared_with_players: false })
      .eq("id", revealedCopyId)
      .select("id");
    expect(hidden.error).toBeNull();
    expect(hidden.data).toEqual([{ id: revealedCopyId }]);
    const dropped = await waitForMessage(
      asPlayer,
      "the key-only DELETE for the hidden handout",
      (message) =>
        payloadId(message) === revealedCopyId &&
        payloadField(message, "operation") === "DELETE"
    );
    expect(payloadField(dropped, "record")).toBeUndefined();
    await waitForMessage(
      asGm,
      "the GM-topic message for the hidden handout",
      (message) => payloadId(message) === revealedCopyId
    );

    // A handout the GM inserts hidden never reaches the player, but
    // reaches the GM; revealing it then delivers it live.
    const hiddenInsert = await gm.client
      .from("world_handouts")
      .insert({
        world_id: started.worldId,
        title: "Sealed until the bell tolls",
        text: "Open when the tide is out.",
        shared_with_players: false,
      })
      .select("id")
      .single();
    expect(hiddenInsert.error).toBeNull();
    if (!hiddenInsert.data) throw new Error("hidden insert returned no row");
    const hiddenId = (hiddenInsert.data as { id: string }).id;
    await waitForMessage(
      asGm,
      "the never-revealed INSERT on the GM topic",
      (message) => payloadId(message) === hiddenId
    );
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(
      asPlayer.messages.some((message) => payloadId(message) === hiddenId)
    ).toBe(false);

    const revealedLive = await gm.client
      .from("world_handouts")
      .update({ shared_with_players: true })
      .eq("id", hiddenId)
      .select("id");
    expect(revealedLive.error).toBeNull();
    expect(revealedLive.data).toEqual([{ id: hiddenId }]);
    await waitForMessage(
      asPlayer,
      "the handout revealed live",
      (message) => payloadId(message) === hiddenId
    );
  });
});
