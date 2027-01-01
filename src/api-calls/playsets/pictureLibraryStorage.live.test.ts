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
  sha256Hex,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

const BUCKET = "picture-library";

// A tiny PNG by signature: the bucket checks the declared type and
// size, never the picture itself.
function pngFile(name = "picture.png", sizeBytes = 8): File {
  const bytes = new Uint8Array(sizeBytes);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10].slice(0, Math.min(sizeBytes, 8)));
  return new File([bytes], name, { type: "image/png" });
}

function jpegFile(name = "preview.jpg"): File {
  return new File([new Uint8Array([255, 216, 255, 224, 0, 16])], name, {
    type: "image/jpeg",
  });
}

// Seam under test: the picture-library bucket (#832, spec #708)
// through the Storage API with each person's own token (ADR 0003).
// Files sit once per adventure under their digest and are never
// overwritten. The creator and a GM of a campaign started from the
// adventure read a file and its preview; a stranger and, for a
// hidden record, a player of that campaign cannot; a GM of another
// world cannot read this adventure's files at all. Writes are the
// creator's in the adventure folder and a world's GMs' in the world
// folder, under digest-shaped names only, and nobody overwrites.
// Deleting is the writer's only while no world's record names the
// file. They skip without a stack, like every other live test.
describe.skipIf(!config)("picture library storage end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  async function removeFolderAsAdmin(prefix: string): Promise<void> {
    const admin = adminClient(cfg);
    const { data } = await admin.storage.from(BUCKET).list(prefix, { limit: 100 });
    const paths = (data ?? [])
      .filter((entry) => entry.id)
      .map((entry) => `${prefix}/${entry.name}`);
    if (paths.length > 0) {
      await admin.storage.from(BUCKET).remove(paths);
    }
  }

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    for (const playsetId of playsetIds) {
      await removeFolderAsAdmin(`playsets/${playsetId}`).catch(() => {});
    }
    for (const worldId of worldIds) {
      await removeFolderAsAdmin(`worlds/${worldId}`).catch(() => {});
    }
    if (worldIds.length > 0) {
      await adminClient(cfg).from("worlds").delete().in("id", worldIds);
      worldIds = [];
    }
    if (campaignIds.length > 0) {
      await adminClient(cfg).from("campaigns").delete().in("id", campaignIds);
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

  async function uploadAs(
    person: LivePerson,
    path: string,
    file: File,
    upsert = false
  ) {
    return person.client.storage.from(BUCKET).upload(path, file, {
      contentType: file.type,
      upsert,
    });
  }

  async function downloadAs(person: LivePerson, path: string) {
    return person.client.storage.from(BUCKET).download(path);
  }

  interface StartedSetup {
    creator: LivePerson;
    gm: LivePerson;
    player: LivePerson;
    outsider: LivePerson;
    playsetId: string;
    worldId: string;
    campaignId: string;
    filePath: string;
    previewPath: string;
  }

  // An adventure with one hidden picture (file and preview uploaded
  // by the creator under their digest names, record inserted), a
  // campaign started from it by another GM, and that campaign's
  // player and a stranger.
  async function setupStartedCampaign(label: string): Promise<StartedSetup> {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Picture Storage Playset",
      playsetIds
    );
    await shareAdventure(cfg, playsetId);

    const digest = sha256Hex(label);
    const filePath = `playsets/${playsetId}/${digest}.png`;
    const previewPath = `playsets/${playsetId}/${digest}-preview.jpg`;
    const uploaded = await uploadAs(creator, filePath, pngFile());
    expect(uploaded.error).toBeNull();
    const previewUploaded = await uploadAs(creator, previewPath, jpegFile());
    expect(previewUploaded.error).toBeNull();

    // Hidden by default: no shared_with_players flag is sent.
    const record = await creator.client.from("playset_pictures").insert({
      playset_id: playsetId,
      storage_name: filePath,
      preview_name: previewPath,
      digest,
      original_file_name: "saltmere-harbour.png",
      mime_type: "image/png",
      caption: "Saltmere harbour at dawn",
      kind: "map",
    });
    expect(record.error).toBeNull();

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Picture Storage Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");

    return {
      creator,
      gm,
      player,
      outsider,
      playsetId,
      worldId: started.worldId,
      campaignId: started.campaignId,
      filePath,
      previewPath,
    };
  }

  it("lets the creator and the starting campaign's GM read a file and its preview, and refuses a non-member and the campaign's player for the hidden picture", { timeout: 180000 }, async () => {
    const setup = await setupStartedCampaign("readable-harbour");

    for (const person of [setup.creator, setup.gm]) {
      const file = await downloadAs(person, setup.filePath);
      expect(file.error).toBeNull();
      expect(file.data).not.toBeNull();
      const preview = await downloadAs(person, setup.previewPath);
      expect(preview.error).toBeNull();
      expect(preview.data).not.toBeNull();
    }

    for (const person of [setup.outsider, setup.player]) {
      const file = await downloadAs(person, setup.filePath);
      expect(file.data).toBeNull();
      expect(file.error).not.toBeNull();
      const preview = await downloadAs(person, setup.previewPath);
      expect(preview.data).toBeNull();
      expect(preview.error).not.toBeNull();
    }
  });

  it("refuses a GM of one world an adventure file and preview of another adventure", { timeout: 180000 }, async () => {
    // A GM whose world was started from adventure A.
    const setupA = await setupStartedCampaign("world-a-harbour");

    // Adventure B, with its own picture file and preview.
    const creatorB = track(await createPerson(cfg, "creator-b"));
    const playsetB = await insertPlaysetAs(
      creatorB,
      "Other Picture Playset",
      playsetIds
    );
    const digestB = sha256Hex("adventure-b-harbour");
    const fileB = `playsets/${playsetB}/${digestB}.png`;
    const previewB = `playsets/${playsetB}/${digestB}-preview.jpg`;
    expect((await uploadAs(creatorB, fileB, pngFile())).error).toBeNull();
    expect((await uploadAs(creatorB, previewB, jpegFile())).error).toBeNull();

    // The owner of adventure B reads both; world A's GM reads neither.
    expect((await downloadAs(creatorB, fileB)).error).toBeNull();
    expect((await downloadAs(creatorB, previewB)).error).toBeNull();
    const refusedFile = await downloadAs(setupA.gm, fileB);
    expect(refusedFile.data).toBeNull();
    expect(refusedFile.error).not.toBeNull();
    const refusedPreview = await downloadAs(setupA.gm, previewB);
    expect(refusedPreview.data).toBeNull();
    expect(refusedPreview.error).not.toBeNull();
  });

  it("refuses every overwrite, by the creator and by a world's GM alike, and accepts only digest-shaped names", { timeout: 180000 }, async () => {
    const setup = await setupStartedCampaign("overwrite-harbour");
    const { creator, gm, playsetId, worldId, filePath } = setup;

    // The creator cannot upload again under the same name, plain or
    // as an upsert; the file stays readable afterwards.
    expect((await uploadAs(creator, filePath, pngFile())).error).not.toBeNull();
    expect(
      (await uploadAs(creator, filePath, pngFile(), true)).error
    ).not.toBeNull();
    expect((await downloadAs(creator, filePath)).error).toBeNull();

    // A world's GM writes in the world's folder, and cannot
    // overwrite there either.
    const worldDigest = sha256Hex("world-folder-harbour");
    const worldPath = `worlds/${worldId}/${worldDigest}.png`;
    expect((await uploadAs(gm, worldPath, pngFile())).error).toBeNull();
    expect((await uploadAs(gm, worldPath, pngFile(), true)).error).not.toBeNull();
    expect((await downloadAs(gm, worldPath)).error).toBeNull();
    // Nor can the GM write into the adventure's folder: that folder
    // is the creator's alone.
    const gmAdventurePath = `playsets/${playsetId}/${sha256Hex("gm-in-adventure-folder")}.png`;
    expect((await uploadAs(gm, gmAdventurePath, pngFile())).error).not.toBeNull();

    // Only digest-shaped names are accepted, in either folder: a
    // plain file name, a preview name with the wrong extension and
    // a nested path are all refused.
    expect(
      (await uploadAs(creator, `playsets/${playsetId}/harbour.png`, pngFile()))
        .error
    ).not.toBeNull();
    expect(
      (
        await uploadAs(
          creator,
          `playsets/${playsetId}/${sha256Hex("wrong-preview")}-preview.png`,
          pngFile()
        )
      ).error
    ).not.toBeNull();
    expect(
      (
        await uploadAs(
          creator,
          `playsets/${playsetId}/nested/${sha256Hex("nested")}.png`,
          pngFile()
        )
      ).error
    ).not.toBeNull();
    expect(
      (await uploadAs(gm, `worlds/${worldId}/harbour.png`, pngFile())).error
    ).not.toBeNull();
  });

  it("refuses deleting an adventure file a world's record names, and allows it once none does", { timeout: 180000 }, async () => {
    const setup = await setupStartedCampaign("deletable-harbour");
    const { creator, gm, worldId, filePath, previewPath } = setup;

    // While the started world's record names the file (and its
    // preview), the creator's delete does not remove them. Storage
    // answers a policy-blocked remove with an empty list and no
    // error, so "nothing removed" plus "still readable" is the
    // refusal, as in the chat image tests.
    const blocked = await creator.client.storage
      .from(BUCKET)
      .remove([filePath, previewPath]);
    expect(blocked.error).toBeNull();
    expect(blocked.data ?? []).toEqual([]);
    expect((await downloadAs(creator, filePath)).error).toBeNull();
    expect((await downloadAs(creator, previewPath)).error).toBeNull();

    // Once no world's record names them -- the world's GM deletes
    // the world record -- the writer's delete works.
    const deletedRecord = await gm.client
      .from("world_pictures")
      .delete()
      .eq("world_id", worldId)
      .select("storage_name");
    expect(deletedRecord.error).toBeNull();
    expect(deletedRecord.data).toEqual([{ storage_name: filePath }]);

    const removed = await creator.client.storage
      .from(BUCKET)
      .remove([filePath, previewPath]);
    expect(removed.error).toBeNull();
    expect(removed.data ?? []).toHaveLength(2);
    expect((await downloadAs(creator, filePath)).error).not.toBeNull();
    expect((await downloadAs(creator, previewPath)).error).not.toBeNull();
  });

  it("refuses a file over 10 MB and an SVG at the bucket", { timeout: 180000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Oversize Playset",
      playsetIds
    );

    // An 11 MB PNG under a digest-shaped name.
    const oversizePath = `playsets/${playsetId}/${sha256Hex("oversize")}.png`;
    const oversize = await uploadAs(
      creator,
      oversizePath,
      pngFile("picture.png", 11 * 1024 * 1024)
    );
    expect(oversize.error).not.toBeNull();
    expect(oversize.data).toBeNull();

    // An SVG, declared as such, under a digest-shaped name.
    const svgPath = `playsets/${playsetId}/${sha256Hex("vector")}.png`;
    const svg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>'],
      "picture.png",
      { type: "image/svg+xml" }
    );
    const svgUpload = await uploadAs(creator, svgPath, svg);
    expect(svgUpload.error).not.toBeNull();
    expect(svgUpload.data).toBeNull();

    // Neither attempt landed.
    expect((await downloadAs(creator, oversizePath)).error).not.toBeNull();
    expect((await downloadAs(creator, svgPath)).error).not.toBeNull();
  });

  it("still lets the other GM's campaign read the adventure's files after the adventure is made private again", { timeout: 180000 }, async () => {
    const setup = await setupStartedCampaign("private-again-harbour");
    expect((await downloadAs(setup.gm, setup.filePath)).error).toBeNull();

    // The adventure goes private again (#828): its shared switch off.
    const { data, error } = await adminClient(cfg)
      .from("playsets")
      .update({ shared: false })
      .eq("id", setup.playsetId)
      .select("id, shared")
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ shared: false });

    // The campaign started from it keeps reading, file and preview.
    expect((await downloadAs(setup.gm, setup.filePath)).error).toBeNull();
    expect((await downloadAs(setup.gm, setup.previewPath)).error).toBeNull();
  });
});
