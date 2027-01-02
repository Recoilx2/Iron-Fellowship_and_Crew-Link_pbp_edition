import { readFileSync } from "node:fs";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader";
import type { AdventureDocument } from "../../../supabase/functions/shared/adventureDocument";
import { applyStagedDocument } from "./applyAdventureDocument";
import { prepareDocument } from "./prepareAdventureDocument";
import { stageDocument } from "./stageAdventureDocument";

const config = liveStackConfig();

// Seam under test: the prepare step's real picture upload through to
// the one apply (#825, #1375). A package's pictures are uploaded by
// the browser and then read back by the apply, so the bucket and
// folder prepare names must be the ones the apply looks in; this test
// runs the fixture's three pictures through both, so the two cannot
// drift apart again. It skips without a stack, like every other live
// test.

// The browser's picture decoding is not in node: the bitmap and the
// canvas are the only faked parts, so the real upload path — prepare's
// bucket and folder, the digest file names and the storage calls —
// runs against the stack. The fixture's pictures are signature-only
// files, so a plain 800 x 600 stand-in bitmap is enough for them.
vi.mock("api-calls/storage/shrinkImage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/storage/shrinkImage")>();
  return {
    ...actual,
    canShrinkInThisEnvironment: () => true,
    drawImageAsBlob: (_source: unknown, _width: number, _height: number, type: string) =>
      Promise.resolve(
        new Blob([new Uint8Array([255, 216, 255, 224, 0, 16])], { type })
      ),
  };
});

const FIXTURE = new URL(
  "../../../supabase/tests/fixtures/the-drowned-bell/",
  import.meta.url
);
const FILE_PATHS = [
  "adventure.json",
  "books/main.md",
  "pictures/saltmere-harbour.jpg",
  "pictures/brother-anselm.png",
  "pictures/letter-from-the-abbot.jpg",
];

/**
 * The fixture's document with only its pictures kept. Prepare turns
 * the notes of places, NPCs and lore entries into note content through
 * a live editor, which needs a DOM this node test does not have, and
 * the other kinds are proved by their own live tests; the pictures and
 * their files here are the fixture's own.
 */
function fixturePicturesDocument(): AdventureDocument {
  const result = readPackageManifest({
    manifestPath: "adventure.json",
    manifestText: readFileSync(new URL("adventure.json", FIXTURE), "utf8"),
    filePaths: FILE_PATHS,
  });
  if ("problems" in result) throw new Error(result.problems.join("; "));
  const { formatVersion, generator, adventure, pictures } = result.document;
  return {
    formatVersion,
    ...(generator !== undefined ? { generator } : {}),
    adventure,
    books: [],
    pictures,
    places: [],
    npcs: [],
    lore: [],
    tables: [],
    handouts: [],
    threats: [],
    chapters: [],
  };
}

function fixtureFiles(): Map<string, Blob> {
  const files = new Map<string, Blob>();
  for (const path of FILE_PATHS) {
    if (path === "adventure.json") continue;
    const name = path.split("/").pop() ?? path;
    files.set(path, new File([readFileSync(new URL(path, FIXTURE))], name));
  }
  return files;
}

describe.skipIf(!config)("preparing a package's pictures (#825, #1375)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  beforeAll(() => {
    // prepare's upload reads each picture's size and draws its preview
    // through the browser's image APIs, which node does not have.
    vi.stubGlobal("createImageBitmap", () =>
      Promise.resolve({ width: 800, height: 600, close: () => {} })
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    const admin = adminClient(cfg);
    for (const playsetId of playsetIds) {
      for (const bucket of ["picture-library", "playset-images"]) {
        const { data } = await admin.storage
          .from(bucket)
          .list(`playsets/${playsetId}`, { limit: 100 });
        const paths = (data ?? [])
          .filter((entry) => entry.id)
          .map((entry) => `playsets/${playsetId}/${entry.name}`);
        if (paths.length > 0) {
          await admin.storage.from(bucket).remove(paths).catch(() => {});
        }
      }
    }
    if (playsetIds.length > 0) {
      await admin.from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  /** The file names a test can see in one folder, or none. */
  async function folderFiles(bucket: string, folder: string): Promise<string[]> {
    const { data, error } = await adminClient(cfg).storage
      .from(bucket)
      .list(folder, { limit: 100 });
    if (error) throw error;
    return (data ?? [])
      .filter((entry) => entry.id)
      .map((entry) => entry.name)
      .sort();
  }

  it("uploads the fixture's pictures where the apply reads them, so the staged document applies with its pictures", { timeout: 120000 }, async () => {
    const creator = await createPerson(cfg, "creator");
    people.push(creator);
    const playsetId = await insertPlaysetAs(
      creator,
      "Prepare Pictures Adventure",
      playsetIds
    );
    await signSingletonInAs(creator);

    // The real upload: prepare picks the bucket and folder, and
    // uploadPictures does the rest.
    const { prepared, failedPictures } = await prepareDocument({
      playsetId,
      document: fixturePicturesDocument(),
      files: fixtureFiles(),
      catalogue: [],
    });

    expect(failedPictures).toEqual([]);
    expect(prepared.pictures).toHaveLength(3);
    const folder = `playsets/${playsetId}`;
    const storedNames: string[] = [];
    for (const picture of prepared.pictures) {
      expect(picture.storageName.startsWith(`${folder}/`)).toBe(true);
      expect(picture.previewName?.startsWith(`${folder}/`)).toBe(true);
      storedNames.push(picture.storageName, ...(picture.previewName ? [picture.previewName] : []));
    }

    // Every file prepare recorded sits in the bucket it uploaded to,
    // and nothing was left in the bucket the library does not read.
    const expectedNames = storedNames
      .map((name) => name.slice(folder.length + 1))
      .sort();
    expect(await folderFiles("picture-library", folder)).toEqual(expectedNames);
    expect(await folderFiles("playset-images", folder)).toEqual([]);

    // The apply reads those files as the creator and writes the
    // records: before #1375 this refused the whole document.
    const stagingId = await stageDocument(playsetId, prepared);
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
    expect(
      rows.map((row: { storage_name: string }) => row.storage_name).sort()
    ).toEqual(prepared.pictures.map((picture) => picture.storageName).sort());
    for (const row of rows) {
      expect(row).toMatchObject({ playset_id: playsetId, shared_with_players: false });
    }
  });
});
