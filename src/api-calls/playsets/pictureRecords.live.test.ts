import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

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

interface PictureInsert {
  playset_id: string;
  storage_name: string;
  preview_name: string;
  digest: string;
  original_file_name: string;
  package_path: string;
  mime_type: string;
  size_bytes: number;
  width: number;
  height: number;
  caption: string;
  tags: string[];
  kind: string;
  shared_with_players?: boolean;
}

/** A picture record inside one playset's folder, named by its digest. */
function pictureRow(
  playsetId: string,
  label: string,
  overrides: Partial<PictureInsert> = {}
): PictureInsert {
  const digest = sha256Hex(label);
  return {
    playset_id: playsetId,
    storage_name: `playsets/${playsetId}/${digest}.png`,
    preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
    digest,
    original_file_name: "saltmere-harbour.png",
    package_path: "maps/saltmere.png",
    mime_type: "image/png",
    size_bytes: 12345,
    width: 800,
    height: 600,
    caption: "Saltmere harbour at dawn",
    tags: ["harbour", "lighthouse"],
    kind: "map",
    ...overrides,
  };
}

// Seam under test: the picture library records (#813) through the data
// API as signed-in people -- the creator writing adventure records
// (inside their own folder only, hidden by default, one row per
// digest), prefix search over caption, tags and file name, the copy
// into a new campaign world at start (deterministic picture ids, the
// same storage names, hidden flags kept), and the world rules (no
// direct client insert/update, GM delete, players read only revealed
// rows). They skip without a stack, like every other live test.
describe.skipIf(!config)("picture library records end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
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

  /** Inserts one picture record as the person; a refusal fails the test. */
  async function insertPictureAs(
    person: LivePerson,
    row: PictureInsert
  ): Promise<string> {
    const { data, error } = await person.client
      .from("playset_pictures")
      .insert(row)
      .select("id")
      .single();
    expect(error).toBeNull();
    if (!data) throw new Error("picture insert returned no row");
    return (data as { id: string }).id;
  }

  it("lets the creator write a record inside their folder, hidden by default, and refuses another adventure's folder, a duplicate digest and a stranger", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const playsetId = await insertPlaysetAs(creator, "Pictures Playset", playsetIds);
    const otherPlaysetId = await insertPlaysetAs(stranger, "Other Playset", playsetIds);

    const row = pictureRow(playsetId, "harbour-dawn");
    // No shared_with_players sent: the record starts hidden.
    const { shared_with_players, ...withoutFlag } = row;
    void shared_with_players;
    const inserted = await creator.client
      .from("playset_pictures")
      .insert(withoutFlag)
      .select("id, shared_with_players, storage_name")
      .single();
    expect(inserted.error).toBeNull();
    expect(inserted.data).toMatchObject({
      shared_with_players: false,
      storage_name: `playsets/${playsetId}/${row.digest}.png`,
    });

    // The same digest again in the same adventure is refused.
    const duplicate = await creator.client
      .from("playset_pictures")
      .insert(row)
      .select("id");
    expect(duplicate.error).not.toBeNull();
    expect(duplicate.data ?? []).toEqual([]);

    // A record naming another adventure's folder is refused by the
    // row check, in the storage name and in the preview name alike.
    const digest = sha256Hex("elsewhere");
    const wrongFolder = await creator.client
      .from("playset_pictures")
      .insert(
        pictureRow(playsetId, "elsewhere", {
          storage_name: `playsets/${otherPlaysetId}/${digest}.png`,
          preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
        })
      )
      .select("id");
    expect(wrongFolder.error).not.toBeNull();
    expect(wrongFolder.data ?? []).toEqual([]);
    const wrongPreview = await creator.client
      .from("playset_pictures")
      .insert(
        pictureRow(playsetId, "elsewhere-2", {
          preview_name: `playsets/${otherPlaysetId}/${sha256Hex("elsewhere-2")}-preview.jpg`,
        })
      )
      .select("id");
    expect(wrongPreview.error).not.toBeNull();
    expect(wrongPreview.data ?? []).toEqual([]);

    // A stranger writing into the creator's adventure is refused by
    // the creator-only rule, and reads nothing back.
    const strangerInsert = await stranger.client
      .from("playset_pictures")
      .insert(pictureRow(playsetId, "stranger-picture"))
      .select("id");
    expect(strangerInsert.error).not.toBeNull();
    const strangerReads = await stranger.client
      .from("playset_pictures")
      .select("id")
      .eq("playset_id", playsetId);
    expect(strangerReads.error).toBeNull();
    expect(strangerReads.data ?? []).toEqual([]);
  });

  it("finds a record by a word prefix on its caption, a tag and its file name", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Search Playset", playsetIds);
    const pictureId = await insertPictureAs(
      creator,
      pictureRow(playsetId, "searchable-harbour", {
        caption: "Saltmere harbour at dawn",
        tags: ["lighthouse"],
        original_file_name: "tide-chart.png",
      })
    );

    const searchIds = async (term: string) => {
      // The raw fts filter (to_tsquery) is the prefix form: "harb:*"
      // matches the lexeme "harbour", which the plain/websearch
      // filters (plainto/websearch_to_tsquery) would not honour.
      const { data, error } = await creator.client
        .from("playset_pictures")
        .select("id")
        .eq("playset_id", playsetId)
        .filter("search_vector", "fts", `${term}:*`);
      expect(error).toBeNull();
      return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
    };

    // "harb" finds the caption's "harbour", "light" the tag
    // "lighthouse" and "tide" the file name "tide-chart.png".
    expect(await searchIds("harb")).toContain(pictureId);
    expect(await searchIds("light")).toContain(pictureId);
    expect(await searchIds("tide")).toContain(pictureId);
  });

  it("copies every record into the new world at start, and there a GM cannot insert or update directly but can delete while a player reads only revealed rows", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const playsetId = await insertPlaysetAs(creator, "Copy Playset", playsetIds);
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);

    const revealedRow = pictureRow(playsetId, "revealed-harbour", {
      caption: "Saltmere harbour at dawn",
      shared_with_players: true,
    });
    const hiddenRow = pictureRow(playsetId, "hidden-vault", {
      caption: "The sunken vault",
      tags: ["vault"],
      original_file_name: "vault.png",
      kind: "lore",
      // shared_with_players omitted: hidden by default.
    });
    const hiddenWithoutFlag: PictureInsert = { ...hiddenRow };
    delete hiddenWithoutFlag.shared_with_players;
    const revealedId = await insertPictureAs(creator, revealedRow);
    const hiddenId = await insertPictureAs(creator, hiddenWithoutFlag);

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Pictures Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");

    // Both records copied, deterministic picture ids, storage names
    // unchanged (the files stay with the adventure), hidden kept.
    const copies = await readAsAdmin(cfg, "world_pictures", "world_id", started.worldId);
    expect(copies).toHaveLength(2);
    const revealedCopyId = sha256CopyId(started.worldId, "picture", revealedId);
    const hiddenCopyId = sha256CopyId(started.worldId, "picture", hiddenId);
    const byId = new Map(copies.map((row) => [row.id, row]));
    expect(byId.get(revealedCopyId)).toMatchObject({
      storage_name: revealedRow.storage_name,
      preview_name: revealedRow.preview_name,
      caption: "Saltmere harbour at dawn",
      tags: ["harbour", "lighthouse"],
      kind: "map",
      shared_with_players: true,
    });
    expect(byId.get(hiddenCopyId)).toMatchObject({
      storage_name: hiddenRow.storage_name,
      caption: "The sunken vault",
      tags: ["vault"],
      kind: "lore",
      shared_with_players: false,
    });

    // The GM reads every row; the player only the revealed one.
    const gmReads = await gm.client
      .from("world_pictures")
      .select("id")
      .eq("world_id", started.worldId)
      .order("id", { ascending: true });
    expect(gmReads.error).toBeNull();
    expect(((gmReads.data ?? []) as Array<{ id: string }>).map((row) => row.id)).toEqual(
      [revealedCopyId, hiddenCopyId].sort()
    );
    const playerReads = await player.client
      .from("world_pictures")
      .select("id")
      .eq("world_id", started.worldId);
    expect(playerReads.error).toBeNull();
    expect(playerReads.data).toEqual([{ id: revealedCopyId }]);

    // Prefix search runs over the copied rows under the same rules:
    // the player finds the revealed caption, never the hidden one.
    const playerSearch = await player.client
      .from("world_pictures")
      .select("id")
      .eq("world_id", started.worldId)
      .filter("search_vector", "fts", "harb:*");
    expect(playerSearch.error).toBeNull();
    expect(playerSearch.data).toEqual([{ id: revealedCopyId }]);
    const playerHiddenSearch = await player.client
      .from("world_pictures")
      .select("id")
      .eq("world_id", started.worldId)
      .filter("search_vector", "fts", "vault:*");
    expect(playerHiddenSearch.error).toBeNull();
    expect(playerHiddenSearch.data ?? []).toEqual([]);

    // A GM inserting or updating a world record directly is refused
    // (no client insert/update rule at all); the rows are unchanged
    // afterwards.
    const gmInsert = await gm.client
      .from("world_pictures")
      .insert({
        world_id: started.worldId,
        storage_name: `worlds/${started.worldId}/${sha256Hex("gm-made")}.png`,
        digest: sha256Hex("gm-made"),
        caption: "Made by hand",
      })
      .select("id");
    expect(gmInsert.error).not.toBeNull();
    expect(gmInsert.data ?? []).toEqual([]);
    // With no update policy to satisfy, the direct update matches
    // zero rows: PostgREST answers successfully with an empty
    // result, and the row below is unchanged -- that is the refusal
    // (the insert above, which has rows to refuse, errors instead).
    const gmUpdate = await gm.client
      .from("world_pictures")
      .update({ caption: "Renamed by hand" })
      .eq("id", revealedCopyId)
      .select("id");
    expect(gmUpdate.error).toBeNull();
    expect(gmUpdate.data ?? []).toEqual([]);
    const unchanged = await readAsAdmin(cfg, "world_pictures", "world_id", started.worldId);
    expect(unchanged).toHaveLength(2);
    expect(unchanged.find((row) => row.id === revealedCopyId)?.caption).toBe(
      "Saltmere harbour at dawn"
    );

    // Deleting directly works for a world GM.
    const gmDelete = await gm.client
      .from("world_pictures")
      .delete()
      .eq("id", hiddenCopyId)
      .select("id");
    expect(gmDelete.error).toBeNull();
    expect(gmDelete.data).toEqual([{ id: hiddenCopyId }]);
    const remaining = await readAsAdmin(cfg, "world_pictures", "world_id", started.worldId);
    expect(remaining.map((row) => row.id)).toEqual([revealedCopyId]);
  });
});
