import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  sha256Hex,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";
import type {
  HandoutDocument,
  ThreatDocument,
} from "../../../supabase/functions/shared/adventureDocument.ts";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader";
import type {
  PreparedDocument,
  PreparedPictureDocument,
} from "../../../supabase/functions/shared/preparedDocument";
import { applyStagedDocument } from "./applyAdventureDocument";
import { stageDocument } from "./stageAdventureDocument";

const config = liveStackConfig();

const BUCKET = "picture-library";

// Seam under test: the apply's handouts (60) and threats (70)
// steps (#869, spec #708) through the real client — the fixture's
// letter, with its picture, and the Drowned Choir at 4 ticks with
// its goal and whenFull land hidden, every other field written
// and threat pictures pointing at new or existing records; a
// handout naming a picture key that does not exist fails naming
// handouts, its key and picture, with nothing written. They skip
// without a stack, like every other live test.
describe.skipIf(!config)("applying a staged document's handouts and threats", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  async function removeFolderAsAdmin(prefix: string): Promise<void> {
    const admin = adminClient(cfg);
    const { data } = await admin.storage
      .from(BUCKET)
      .list(prefix, { limit: 100 });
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
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpAdventure(label: string) {
    const creator = await createPerson(cfg, "creator");
    people.push(creator);
    const playsetId = await insertPlaysetAs(creator, label, playsetIds);
    return { creator, playsetId };
  }

  /** A tiny file by signature: the bucket checks the declared type, never the picture. */
  function pictureFile(mimeType: string): File {
    const bytes =
      mimeType === "image/jpeg"
        ? new Uint8Array([255, 216, 255, 224, 0, 16])
        : new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    return new File([bytes], "picture", { type: mimeType });
  }

  /** Uploads a picture's file and preview into one adventure folder, as its creator. */
  async function uploadPictureFiles(
    person: LivePerson,
    storageName: string,
    previewName: string,
    mimeType: string
  ): Promise<void> {
    const file = await person.client.storage
      .from(BUCKET)
      .upload(storageName, pictureFile(mimeType), {
        contentType: mimeType,
        upsert: false,
      });
    expect(file.error).toBeNull();
    const preview = await person.client.storage
      .from(BUCKET)
      .upload(previewName, pictureFile("image/jpeg"), {
        contentType: "image/jpeg",
        upsert: false,
      });
    expect(preview.error).toBeNull();
  }

  /** One prepared picture item naming the given digest's files in the adventure's folder. */
  function pictureItem(
    playsetId: string,
    digest: string,
    overrides: Partial<PreparedPictureDocument> = {}
  ): PreparedPictureDocument {
    return {
      key: "abbot-letter",
      caption: "A letter from the abbot",
      tags: [],
      kind: "handout",
      hidden: true,
      storageName: `playsets/${playsetId}/${digest}.jpg`,
      previewName: `playsets/${playsetId}/${digest}-preview.jpg`,
      digest,
      originalFileName: "letter-from-the-abbot.jpg",
      packagePath: "pictures/letter-from-the-abbot.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1234,
      width: 800,
      height: 600,
      ...overrides,
    };
  }

  /** Uploads one picture's files and returns its prepared item. */
  async function uploadedPicture(
    creator: LivePerson,
    playsetId: string,
    key: string,
    label: string
  ): Promise<PreparedPictureDocument> {
    const digest = sha256Hex(label);
    const item = pictureItem(playsetId, digest, { key });
    await uploadPictureFiles(
      creator,
      item.storageName,
      item.previewName as string,
      item.mimeType
    );
    return item;
  }

  /** A small prepared document holding only what a test varies. */
  function minimalPrepared(
    overrides: Partial<PreparedDocument> = {}
  ): PreparedDocument {
    return {
      formatVersion: 1,
      adventure: {
        name: "Changed Name",
        description: "A description.",
        introduction: "An introduction.",
        useSettingTruths: false,
      },
      books: [],
      pictures: [],
      places: [],
      npcs: [],
      lore: [],
      tables: [],
      handouts: [],
      threats: [],
      chapters: [],
      ...overrides,
    };
  }

  it("applies the fixture's letter with its picture and the Drowned Choir at 4 ticks, both hidden", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure(
      "Apply Handouts Threats Fixture"
    );
    const fixture = new URL(
      "../../../supabase/tests/fixtures/the-drowned-bell/",
      import.meta.url
    );
    const manifestText = readFileSync(
      new URL("adventure.json", fixture),
      "utf8"
    );
    const result = readPackageManifest({
      manifestPath: "adventure.json",
      manifestText,
      filePaths: [
        "adventure.json",
        "books/main.md",
        "pictures/saltmere-harbour.jpg",
        "pictures/brother-anselm.png",
        "pictures/letter-from-the-abbot.jpg",
      ],
    });
    if ("problems" in result) throw new Error(result.problems.join("; "));

    const pictures: PreparedPictureDocument[] = [];
    for (const [index, picture] of result.document.pictures.entries()) {
      const digest = sha256Hex(`${playsetId}:${picture.file}`);
      const extension = picture.file.endsWith(".png") ? "png" : "jpg";
      const mimeType = extension === "png" ? "image/png" : "image/jpeg";
      const storageName = `playsets/${playsetId}/${digest}.${extension}`;
      const previewName = `playsets/${playsetId}/${digest}-preview.jpg`;
      await uploadPictureFiles(creator, storageName, previewName, mimeType);
      pictures.push({
        key: picture.key,
        caption: picture.caption,
        tags: picture.tags,
        kind: picture.kind,
        hidden: picture.hidden,
        storageName,
        previewName,
        digest,
        originalFileName: picture.file.split("/").pop() ?? picture.file,
        packagePath: picture.file,
        mimeType,
        sizeBytes: 1000 + index,
        width: 800 - index,
        height: 600 - index,
      });
    }

    await signSingletonInAs(creator);
    const stagingId = await stageDocument(
      playsetId,
      minimalPrepared({
        pictures,
        handouts: result.document.handouts,
        threats: result.document.threats,
      })
    );
    const applied = await applyStagedDocument({ playsetId, stagingId });

    expect(applied.counts.handouts).toBe(2);
    expect(applied.counts.threats).toBe(2);
    expect(Object.keys(applied.ids.handouts ?? {}).sort()).toEqual([
      "letter",
      "tide-chart",
    ]);
    expect(Object.keys(applied.ids.threats ?? {}).sort()).toEqual([
      "drowned-choir",
      "salt-witch",
    ]);

    const handouts = await readAsAdmin(
      cfg,
      "playset_handouts",
      "playset_id",
      playsetId
    );
    const letter = handouts.find(
      (row: { id: string }) => row.id === applied.ids.handouts?.["letter"]
    );
    expect(letter).toMatchObject({
      playset_id: playsetId,
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
      picture_id: applied.ids.pictures?.["abbot-letter"],
      shared_with_players: false,
      sort_order: 0,
    });
    const tideChart = handouts.find(
      (row: { id: string }) => row.id === applied.ids.handouts?.["tide-chart"]
    );
    expect(tideChart).toMatchObject({
      title: "Tide chart",
      text: "",
      picture_id: applied.ids.pictures?.["harbour-map"],
      shared_with_players: false,
      sort_order: 1,
    });

    const threats = await readAsAdmin(
      cfg,
      "playset_threats",
      "playset_id",
      playsetId
    );
    const choir = threats.find(
      (row: { id: string }) =>
        row.id === applied.ids.threats?.["drowned-choir"]
    );
    expect(choir).toMatchObject({
      playset_id: playsetId,
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 4,
      description: "",
      picture_ids: [],
      shared_with_players: false,
      sort_order: 0,
    });
    const gmDetails = await readAsAdmin(
      cfg,
      "playset_threat_gm_details",
      "threat_id",
      choir.id
    );
    expect(gmDetails).toHaveLength(1);
    expect(gmDetails[0]).toMatchObject({
      goal: "Ring the bell at the spring tide",
      when_full:
        "The bell rings at the spring tide and the drowned walk into Saltmere.",
      notes: "",
    });

    const witch = threats.find(
      (row: { id: string }) => row.id === applied.ids.threats?.["salt-witch"]
    );
    expect(witch).toMatchObject({
      name: "The Salt Witch",
      rank: "dangerous",
      menace_ticks: 0,
      shared_with_players: false,
    });
  });

  it("writes every handout and threat field, with pictures at new and existing records and hidden by default", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure(
      "Apply Handouts Threats Fields"
    );
    await signSingletonInAs(creator);

    // An existing picture record, added by an earlier apply.
    const existingItem = await uploadedPicture(
      creator,
      playsetId,
      "existing-mask",
      "existing-mask"
    );
    const firstStagingId = await stageDocument(
      playsetId,
      minimalPrepared({ pictures: [existingItem] })
    );
    const firstApplied = await applyStagedDocument({
      playsetId,
      stagingId: firstStagingId,
    });
    const existingId = firstApplied.ids.pictures?.["existing-mask"];
    expect(existingId).toBeTruthy();

    const newItem = await uploadedPicture(
      creator,
      playsetId,
      "choir-mask",
      "choir-mask"
    );
    const handout: HandoutDocument = {
      key: "notice",
      title: "A notice on the abbey door",
      text: "",
      picture: { id: existingId as string },
      hidden: false,
    };
    const postedHandout: HandoutDocument = {
      key: "posted-notice",
      title: "A notice already posted",
      text: "Read this on the door.",
      hidden: false,
    };
    // Hidden left out of the first handout: it defaults to hidden.
    delete (handout as Partial<HandoutDocument>).hidden;
    const threat: ThreatDocument = {
      key: "drowned-choir",
      name: "The Drowned Choir",
      rank: "epic",
      goal: "Ring the bell at the spring tide",
      description: "A singing that rises under the water.",
      whenFull: "The bell rings and the drowned walk into Saltmere.",
      notes: "Mark menace when the tide turns.",
      menaceTicks: 40,
      pictures: ["choir-mask", { id: existingId as string }],
      hidden: true,
    };
    // Hidden left out: the threat defaults to hidden.
    delete (threat as Partial<ThreatDocument>).hidden;

    const stagingId = await stageDocument(
      playsetId,
      minimalPrepared({
        pictures: [newItem],
        handouts: [handout, postedHandout],
        threats: [threat],
      })
    );
    const applied = await applyStagedDocument({ playsetId, stagingId });

    const handouts = await readAsAdmin(
      cfg,
      "playset_handouts",
      "playset_id",
      playsetId
    );
    expect(handouts).toHaveLength(2);
    const notice = handouts.find(
      (row: { id: string }) => row.id === applied.ids.handouts?.["notice"]
    );
    expect(notice).toMatchObject({
      title: "A notice on the abbey door",
      text: "",
      picture_id: existingId,
      shared_with_players: false,
    });
    const posted = handouts.find(
      (row: { id: string }) =>
        row.id === applied.ids.handouts?.["posted-notice"]
    );
    expect(posted).toMatchObject({
      title: "A notice already posted",
      text: "Read this on the door.",
      picture_id: null,
      shared_with_players: true,
    });

    const threats = await readAsAdmin(
      cfg,
      "playset_threats",
      "playset_id",
      playsetId
    );
    expect(threats).toHaveLength(1);
    expect(threats[0]).toMatchObject({
      id: applied.ids.threats?.["drowned-choir"],
      name: "The Drowned Choir",
      rank: "epic",
      menace_ticks: 40,
      description: "A singing that rises under the water.",
      picture_ids: [applied.ids.pictures?.["choir-mask"], existingId],
      shared_with_players: false,
    });
    const gmDetails = await readAsAdmin(
      cfg,
      "playset_threat_gm_details",
      "threat_id",
      threats[0].id
    );
    expect(gmDetails).toHaveLength(1);
    expect(gmDetails[0]).toMatchObject({
      goal: "Ring the bell at the spring tide",
      when_full: "The bell rings and the drowned walk into Saltmere.",
      notes: "Mark menace when the tide turns.",
    });
  });

  it("a handout naming a picture key that does not exist fails naming handouts, its key and picture, and writes nothing", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure(
      "Apply Bad Picture Handout"
    );
    const item = await uploadedPicture(
      creator,
      playsetId,
      "abbot-letter",
      "bad-picture-letter"
    );
    const handout: HandoutDocument = {
      key: "letter",
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
      picture: "no-such-picture",
      hidden: true,
    };

    await signSingletonInAs(creator);
    const stagingId = await stageDocument(
      playsetId,
      minimalPrepared({ pictures: [item], handouts: [handout] })
    );
    const failure: unknown = await applyStagedDocument({
      playsetId,
      stagingId,
    }).then(
      () => null,
      (error: unknown) => error
    );

    expect(failure).toMatchObject({ code: "23514" });
    expect((failure as { message: string }).message).toMatch(
      /handouts "letter": picture/
    );
    expect((failure as { message: string }).message).toContain(
      "no-such-picture"
    );
    // Nothing was written: no handout, no picture, not the header.
    expect(
      await readAsAdmin(cfg, "playset_handouts", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_pictures", "playset_id", playsetId)
    ).toEqual([]);
    const [playset] = await readAsAdmin(cfg, "playsets", "id", playsetId);
    expect(playset?.name).toBe("Apply Bad Picture Handout");
  });
});
