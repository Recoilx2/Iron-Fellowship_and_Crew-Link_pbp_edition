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
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader";
import type {
  PreparedDocument,
  PreparedPictureDocument,
} from "../../../supabase/functions/shared/preparedDocument";
import { applyStagedDocument } from "./applyAdventureDocument";
import { stageDocument } from "./stageAdventureDocument";

const config = liveStackConfig();

const BUCKET = "picture-library";

// Seam under test: the apply's pictures step (#835, spec #708)
// through the real client — the fixture's three pictures,
// uploaded to the picture-library bucket first, land as hidden
// playset_pictures records with every stored file fact and the
// ids map naming them; a picture naming a missing file, or a
// file in another adventure's folder, fails naming its key and
// file with nothing written; and a digest the adventure already
// holds (listed twice, or re-dropped) maps to the one existing
// record. They skip without a stack, like every other live test.
describe.skipIf(!config)("applying a staged document's pictures", () => {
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
      key: "harbour-map",
      caption: "Saltmere harbour at low tide",
      tags: ["harbour", "map"],
      kind: "map",
      hidden: true,
      storageName: `playsets/${playsetId}/${digest}.png`,
      previewName: `playsets/${playsetId}/${digest}-preview.jpg`,
      digest,
      originalFileName: "saltmere-harbour.png",
      packagePath: "pictures/saltmere-harbour.png",
      mimeType: "image/png",
      sizeBytes: 1234,
      width: 800,
      height: 600,
      ...overrides,
    };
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

  it("applies the fixture's three uploaded pictures as hidden records with every field, and maps their keys", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure("Apply Pictures Fixture");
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
      const mimeType =
        extension === "png" ? "image/png" : "image/jpeg";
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
      minimalPrepared({ pictures })
    );
    const applied = await applyStagedDocument({ playsetId, stagingId });

    expect(applied.counts.pictures).toBe(3);
    expect(Object.keys(applied.ids.pictures ?? {}).sort()).toEqual([
      "abbot-letter",
      "anselm",
      "harbour-map",
    ]);

    const rows = await readAsAdmin(
      cfg,
      "playset_pictures",
      "playset_id",
      playsetId
    );
    expect(rows).toHaveLength(3);
    for (const picture of pictures) {
      const row = rows.find(
        (candidate: { id: string }) =>
          candidate.id === applied.ids.pictures?.[picture.key]
      );
      expect(row).toMatchObject({
        playset_id: playsetId,
        storage_name: picture.storageName,
        preview_name: picture.previewName,
        digest: picture.digest,
        original_file_name: picture.originalFileName,
        package_path: picture.packagePath,
        mime_type: picture.mimeType,
        size_bytes: picture.sizeBytes,
        width: picture.width,
        height: picture.height,
        caption: picture.caption,
        tags: picture.tags,
        kind: picture.kind,
        shared_with_players: false,
      });
    }
  });

  it("a picture naming a file that is not in the folder fails naming its key and file, and rolls everything back", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure("Apply Missing Picture");
    const uploadedDigest = sha256Hex("uploaded-harbour");
    await uploadPictureFiles(
      creator,
      `playsets/${playsetId}/${uploadedDigest}.png`,
      `playsets/${playsetId}/${uploadedDigest}-preview.jpg`,
      "image/png"
    );
    const missing = pictureItem(playsetId, sha256Hex("missing-letter"), {
      key: "abbot-letter",
      caption: "A letter that was never uploaded",
      kind: "handout",
    });
    const prepared = minimalPrepared({
      pictures: [
        pictureItem(playsetId, uploadedDigest, { key: "harbour-map" }),
        missing,
      ],
    });

    await signSingletonInAs(creator);
    const stagingId = await stageDocument(playsetId, prepared);
    const failure: unknown = await applyStagedDocument({
      playsetId,
      stagingId,
    }).then(
      () => null,
      (error: unknown) => error
    );

    expect(failure).toMatchObject({ code: "23514" });
    expect((failure as { message: string }).message).toMatch(
      /pictures "abbot-letter": file/
    );
    expect(
      (failure as { message: string }).message
    ).toContain(missing.storageName);
    // Nothing was written: neither picture, and not the header.
    expect(
      await readAsAdmin(cfg, "playset_pictures", "playset_id", playsetId)
    ).toEqual([]);
    const [playset] = await readAsAdmin(cfg, "playsets", "id", playsetId);
    expect(playset?.name).toBe("Apply Missing Picture");
  });

  it("a picture naming a file in another adventure's folder fails naming its key and file, and writes nothing", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure("Apply Other Folder Picture");
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Other Picture Adventure",
      playsetIds
    );
    const digest = sha256Hex("other-folder-harbour");
    const storageName = `playsets/${otherPlaysetId}/${digest}.png`;
    const previewName = `playsets/${otherPlaysetId}/${digest}-preview.jpg`;
    await uploadPictureFiles(creator, storageName, previewName, "image/png");

    const prepared = minimalPrepared({
      pictures: [pictureItem(playsetId, digest, { key: "harbour-map" })],
    });
    // The item names the other adventure's uploaded files.
    prepared.pictures[0] = {
      ...prepared.pictures[0],
      storageName,
      previewName,
    } as PreparedPictureDocument;

    await signSingletonInAs(creator);
    const stagingId = await stageDocument(playsetId, prepared);
    const failure: unknown = await applyStagedDocument({
      playsetId,
      stagingId,
    }).then(
      () => null,
      (error: unknown) => error
    );

    expect(failure).toMatchObject({ code: "23514" });
    expect((failure as { message: string }).message).toMatch(
      /pictures "harbour-map": file/
    );
    expect(
      (failure as { message: string }).message
    ).toContain(storageName);
    expect(
      await readAsAdmin(cfg, "playset_pictures", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_pictures", "playset_id", otherPlaysetId)
    ).toEqual([]);
  });

  it("two items with one digest give one record and both keys map to it, and re-dropping the picture adds nothing", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure("Apply Duplicate Picture");
    const digest = sha256Hex("duplicate-harbour");
    await uploadPictureFiles(
      creator,
      `playsets/${playsetId}/${digest}.png`,
      `playsets/${playsetId}/${digest}-preview.jpg`,
      "image/png"
    );

    // Hidden left out of both items: the record defaults to hidden.
    const first = pictureItem(playsetId, digest, { key: "harbour-map" });
    delete (first as Partial<PreparedPictureDocument>).hidden;
    const second = pictureItem(playsetId, digest, {
      key: "harbour-again",
      caption: "The same harbour, listed twice",
    });
    delete (second as Partial<PreparedPictureDocument>).hidden;

    await signSingletonInAs(creator);
    const stagingId = await stageDocument(
      playsetId,
      minimalPrepared({ pictures: [first, second] })
    );
    const applied = await applyStagedDocument({ playsetId, stagingId });

    const recordId = applied.ids.pictures?.["harbour-map"];
    expect(recordId).toBeTruthy();
    expect(applied.ids.pictures?.["harbour-again"]).toBe(recordId);
    let rows = await readAsAdmin(
      cfg,
      "playset_pictures",
      "playset_id",
      playsetId
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: recordId,
      digest,
      shared_with_players: false,
    });

    // Re-dropping the same folder names the digest again under a
    // new key: it maps to the existing record, still one row.
    const redropped = pictureItem(playsetId, digest, {
      key: "harbour-redropped",
      kind: "map",
    });
    const secondStagingId = await stageDocument(
      playsetId,
      minimalPrepared({ pictures: [redropped] })
    );
    const reapplied = await applyStagedDocument({
      playsetId,
      stagingId: secondStagingId,
    });
    expect(reapplied.ids.pictures?.["harbour-redropped"]).toBe(recordId);
    rows = await readAsAdmin(cfg, "playset_pictures", "playset_id", playsetId);
    expect(rows).toHaveLength(1);
  });
});
