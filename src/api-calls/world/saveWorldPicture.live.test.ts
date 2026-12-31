import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import { saveWorldPicture } from "api-calls/world/saveWorldPicture";
import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
  personClient,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  sha256Hex,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: saving a world picture record through the
// save_world_picture database function (#814) as signed-in people --
// a world GM adding a record for a file in the world's own folder
// and in its own adventure's folder and editing caption, tags and
// kind, a player, a stranger and a GM naming another adventure's
// folder refused with nothing written, and an update that tries to
// change the file, preview, digest or hidden flag refused while a
// repeated save with the same id leaves one record. They skip
// without a stack, like every other live test.
describe.skipIf(!config)("world picture save end to end", () => {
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

  async function setUpWorld(label: string) {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const playsetId = await insertPlaysetAs(creator, label, playsetIds);
    const otherPlaysetId = await insertPlaysetAs(
      stranger,
      `${label} elsewhere`,
      playsetIds
    );
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);
    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: label,
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");
    return {
      gm,
      player,
      stranger,
      worldId: started.worldId,
      playsetId,
      otherPlaysetId,
    };
  }

  function picturePayload(
    worldId: string,
    playsetId: string,
    label: string,
    overrides: Record<string, unknown> = {}
  ) {
    const digest = sha256Hex(label);
    return {
      id: randomUUID(),
      storage_name: `worlds/${worldId}/${digest}.png`,
      preview_name: `worlds/${worldId}/${digest}-preview.jpg`,
      digest,
      original_file_name: "harbour.png",
      package_path: "pictures/harbour.png",
      mime_type: "image/png",
      size_bytes: 12345,
      width: 800,
      height: 600,
      caption: "Saltmere harbour at dawn",
      tags: ["harbour"],
      kind: "map",
      playsetId,
      ...overrides,
    };
  }

  /** Saves a picture as the person through the RPC; returns the rpc result. */
  async function saveAs(person: LivePerson, worldId: string, picture: Record<string, unknown>) {
    const { playsetId: _playsetId, ...payload } = picture;
    void _playsetId;
    return person.client.rpc("save_world_picture", {
      p_world_id: worldId,
      p_picture: payload,
    });
  }

  it("lets a GM add records in the world's folder and its adventure's folder and edit caption, tags and kind, leaving one record per id", { timeout: 120000 }, async () => {
    const { gm, worldId, playsetId } = await setUpWorld("Save World Pictures");

    // In the world's own worlds/<world id>/ folder, through the
    // browser call as the signed-in GM.
    const worldPicture = picturePayload(worldId, playsetId, "world-folder");
    await signSingletonInAs(gm);
    const saved = await saveWorldPicture({
      worldId,
      picture: {
        id: worldPicture.id,
        storageName: worldPicture.storage_name,
        previewName: worldPicture.preview_name,
        digest: worldPicture.digest,
        originalFileName: "harbour.png",
        packagePath: "pictures/harbour.png",
        mimeType: "image/png",
        sizeBytes: 12345,
        width: 800,
        height: 600,
        caption: "Saltmere harbour at dawn",
        tags: ["harbour"],
        kind: "map",
      },
    });
    expect(saved.pictureId).toBe(worldPicture.id);
    let rows = await readAsAdmin(cfg, "world_pictures", "id", worldPicture.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      world_id: worldId,
      storage_name: worldPicture.storage_name,
      caption: "Saltmere harbour at dawn",
      shared_with_players: false,
    });

    // In the world's own adventure's playsets/<playset id>/ folder.
    const adventurePicture = picturePayload(worldId, playsetId, "adventure-folder", {
      storage_name: `playsets/${playsetId}/${sha256Hex("adventure-folder")}.png`,
      preview_name: `playsets/${playsetId}/${sha256Hex("adventure-folder")}-preview.jpg`,
    });
    const adventureSaved = await saveAs(gm, worldId, adventurePicture);
    expect(adventureSaved.error).toBeNull();
    expect(adventureSaved.data).toBe(adventurePicture.id);

    // Editing caption, tags and kind, repeated with the same id:
    // still one record, hidden flag untouched.
    const edited = await saveAs(gm, worldId, {
      ...worldPicture,
      caption: "Saltmere harbour at dusk",
      tags: ["harbour", "dusk"],
      kind: "scene",
    });
    expect(edited.error).toBeNull();
    expect(edited.data).toBe(worldPicture.id);
    rows = await readAsAdmin(cfg, "world_pictures", "id", worldPicture.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      caption: "Saltmere harbour at dusk",
      tags: ["harbour", "dusk"],
      kind: "scene",
      storage_name: worldPicture.storage_name,
      digest: worldPicture.digest,
      shared_with_players: false,
    });
    const all = await readAsAdmin(cfg, "world_pictures", "world_id", worldId);
    expect(all).toHaveLength(2);
  });

  it("refuses a player, a stranger and a GM naming another adventure's folder, writing nothing", { timeout: 120000 }, async () => {
    const { gm, player, stranger, worldId, playsetId, otherPlaysetId } =
      await setUpWorld("Refused World Pictures");

    for (const caller of [player, stranger]) {
      const refused = await saveAs(
        caller,
        worldId,
        picturePayload(worldId, playsetId, `refused-${caller.userId}`)
      );
      expect(refused.data).toBeNull();
      expect(refused.error?.code).toBe("42501");
    }
    const anon = await personClient(cfg).rpc("save_world_picture", {
      p_world_id: worldId,
      p_picture: (() => {
        const { playsetId: _p, ...rest } = picturePayload(
          worldId,
          playsetId,
          "refused-anon"
        );
        void _p;
        return rest;
      })(),
    });
    expect(anon.data).toBeNull();
    expect(anon.error).not.toBeNull();

    // A GM naming another adventure's folder -- in the file and in
    // the preview alike -- is refused as a bad shape.
    const wrongFolder = picturePayload(worldId, playsetId, "elsewhere-file", {
      storage_name: `playsets/${otherPlaysetId}/${sha256Hex("elsewhere-file")}.png`,
    });
    const wrongFile = await saveAs(gm, worldId, wrongFolder);
    expect(wrongFile.data).toBeNull();
    expect(wrongFile.error?.code).toBe("23514");
    const wrongPreviewPicture = picturePayload(worldId, playsetId, "elsewhere-preview", {
      preview_name: `playsets/${otherPlaysetId}/${sha256Hex("elsewhere-preview")}-preview.jpg`,
    });
    const wrongPreview = await saveAs(gm, worldId, wrongPreviewPicture);
    expect(wrongPreview.data).toBeNull();
    expect(wrongPreview.error?.code).toBe("23514");

    // Nothing was written by any refusal.
    const rows = await readAsAdmin(cfg, "world_pictures", "world_id", worldId);
    expect(rows).toEqual([]);
  });

  it("refuses an update that tries to change the file, preview, digest or hidden flag, keeping the old record", { timeout: 120000 }, async () => {
    const { gm, worldId, playsetId } = await setUpWorld("Immutable World Pictures");
    const picture = picturePayload(worldId, playsetId, "kept-file");
    const saved = await saveAs(gm, worldId, picture);
    expect(saved.error).toBeNull();

    const otherDigest = sha256Hex("other-file");
    const attempts: Array<Record<string, unknown>> = [
      { ...picture, storage_name: `worlds/${worldId}/${otherDigest}.png` },
      {
        ...picture,
        preview_name: `worlds/${worldId}/${otherDigest}-preview.jpg`,
      },
      { ...picture, digest: otherDigest },
      { ...picture, shared_with_players: true },
    ];
    for (const attempt of attempts) {
      const refused = await saveAs(gm, worldId, attempt);
      expect(refused.data).toBeNull();
      expect(refused.error?.code).toBe("23514");
    }

    const rows = await readAsAdmin(cfg, "world_pictures", "id", picture.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      storage_name: picture.storage_name,
      preview_name: picture.preview_name,
      digest: picture.digest,
      shared_with_players: false,
    });
  });
});
