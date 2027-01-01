import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import {
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  deleteAdventuresAndFiles,
  insertPlaysetAs,
  noteContent,
  readAsAdmin,
  sha256Hex,
  signSingletonInAs,
  signSingletonOut,
  uploadPictureFilesAs,
} from "api-calls/testing/playsetLiveHarness";
import type {
  ChapterDocument,
  SceneDocument,
} from "../../../supabase/functions/shared/adventureDocument.ts";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader";
import type {
  PreparedDocument,
  PreparedPictureDocument,
} from "../../../supabase/functions/shared/preparedDocument";
import { applyStagedDocument } from "./applyAdventureDocument";
import { discardStaging, stageDocument } from "./stageAdventureDocument";

const config = liveStackConfig();

// Seam under test: the apply's chapters (80) and scenes (90) steps
// (#870, spec #708) through the real client — the fixture's
// "Arrival" chapter lands with "The harbour at dusk" in story order,
// every Markdown field, the three outcomes, its links pointing at
// the new NPC, place, handout, threat and picture ids, and its
// passage kept; a scene links an existing NPC and an existing
// library picture of the same adventure by id; a document with no
// books stores its passage against the adventure's only stored
// book; and a scene naming a key nothing has fails with its key and
// field, writing nothing. They skip without a stack, like every
// other live test.
describe.skipIf(!config)("applying a staged document's chapters and scenes", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    await deleteAdventuresAndFiles(cfg, playsetIds);
    playsetIds = [];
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

  const FIXTURE = new URL(
    "../../../supabase/tests/fixtures/the-drowned-bell/",
    import.meta.url
  );

  /** The fixture's manifest, read with every file it names. */
  function fixtureDocument() {
    const manifestText = readFileSync(
      new URL("adventure.json", FIXTURE),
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
    return result.document;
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

  /**
   * The fixture's whole document as a prepared one, its picture files
   * uploaded for this adventure. `books` names the fixture's one book
   * by key and title, with no sections staged: the scenes step only
   * needs the keys a passage leaves out (books themselves are a later
   * ticket's step).
   */
  async function fixturePrepared(
    creator: LivePerson,
    playsetId: string
  ): Promise<PreparedDocument> {
    const document = fixtureDocument();
    const pictures: PreparedPictureDocument[] = [];
    for (const [index, picture] of document.pictures.entries()) {
      const digest = sha256Hex(`${playsetId}:${picture.file}`);
      const extension = picture.file.endsWith(".png") ? "png" : "jpg";
      const mimeType = extension === "png" ? "image/png" : "image/jpeg";
      const storageName = `playsets/${playsetId}/${digest}.${extension}`;
      const previewName = `playsets/${playsetId}/${digest}-preview.jpg`;
      await uploadPictureFilesAs(creator, storageName, previewName, mimeType);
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
    return minimalPrepared({
      books: [{ key: "main", title: "The Drowned Bell", sections: [] }],
      pictures,
      places: document.places.map((place) => {
        const { description, gmNotes, ...rest } = place;
        return {
          ...rest,
          publicNoteContent: noteContent(description),
          gmNoteContent: noteContent(gmNotes),
        };
      }),
      npcs: document.npcs.map((npc) => {
        const { description, gmNotes, ...rest } = npc;
        return {
          ...rest,
          publicNoteContent: noteContent(description),
          gmNoteContent: noteContent(gmNotes),
        };
      }),
      handouts: document.handouts,
      threats: document.threats,
      chapters: document.chapters,
    });
  }

  /** A scene carrying only what a test varies, every list empty. */
  function bareScene(
    key: string,
    overrides: Partial<SceneDocument> = {}
  ): SceneDocument {
    return {
      key,
      title: key,
      opening: "",
      stakes: "",
      intent: "",
      notes: "",
      npcs: [],
      places: [],
      handouts: [],
      threats: [],
      pictures: [],
      ...overrides,
    };
  }

  /** One chapter carrying the given scenes. */
  function chapterOf(key: string, scenes: SceneDocument[]): ChapterDocument {
    return { key, title: key, summary: "", scenes };
  }

  it("applies the fixture's chapter and its scenes with every field, every link and the passages", { timeout: 180000 }, async () => {
    const { creator, playsetId } = await setUpAdventure(
      "Apply Chapters Scenes Fixture"
    );
    const prepared = await fixturePrepared(creator, playsetId);
    await signSingletonInAs(creator);
    const stagingId = await stageDocument(playsetId, prepared);

    const applied = await applyStagedDocument({ playsetId, stagingId });

    // The apply counts each kind from the document's top-level list,
    // and scenes nest inside their chapters, so its scenes count is 0:
    // the scenes are counted through their ids below.
    expect(applied.counts.chapters).toBe(2);
    expect(applied.counts.scenes).toBe(0);
    expect(applied.counts.pictures).toBe(3);
    expect(applied.counts.places).toBe(2);
    expect(applied.counts.npcs).toBe(2);
    expect(applied.counts.handouts).toBe(2);
    expect(applied.counts.threats).toBe(2);
    expect(Object.keys(applied.ids.chapters ?? {}).sort()).toEqual([
      "aftermath",
      "arrival",
    ]);
    expect(Object.keys(applied.ids.scenes ?? {}).sort()).toEqual([
      "bell-tower",
      "harbour",
    ]);

    const chapters = await readAsAdmin(
      cfg,
      "playset_chapters",
      "playset_id",
      playsetId
    );
    expect(chapters).toHaveLength(2);
    const arrival = chapters.find(
      (row: { id: string }) => row.id === applied.ids.chapters?.["arrival"]
    );
    expect(arrival).toMatchObject({
      title: "Arrival",
      summary: "The party reaches Saltmere as the tide refuses to turn.",
      sort_order: 0,
    });
    const aftermath = chapters.find(
      (row: { id: string }) => row.id === applied.ids.chapters?.["aftermath"]
    );
    expect(aftermath).toMatchObject({
      title: "Aftermath",
      summary: "",
      sort_order: 1,
    });

    const scenes = await readAsAdmin(
      cfg,
      "playset_scenes",
      "playset_id",
      playsetId
    );
    expect(scenes).toHaveLength(2);

    // "The harbour at dusk" first in its chapter, every field as the
    // document writes it, and every link pointing at the new ids of
    // the document's own NPC, place, handout, threat and picture.
    const harbour = scenes.find(
      (row: { id: string }) => row.id === applied.ids.scenes?.["harbour"]
    );
    expect(harbour).toMatchObject({
      playset_id: playsetId,
      chapter_id: applied.ids.chapters?.["arrival"],
      sort_order: 0,
      title: "The harbour at dusk",
      opening: "The ferry grinds against a jetty that should be dry.",
      stakes: "Whether the town trusts the newcomers.",
      intent: "The party meets Brother Anselm and hears the bell.",
      win_outcome: "Anselm takes them to the abbey that night.",
      lose_outcome: "The town shuts its doors; the choir marks menace.",
      skip_outcome:
        "The party goes straight to the abbey; Anselm follows them.",
      notes: "Let the bell be heard once, muffled by water.",
      npc_ids: [applied.ids.npcs?.["anselm"]],
      place_ids: [applied.ids.places?.["saltmere"]],
      handout_ids: [applied.ids.handouts?.["letter"]],
      threat_ids: [applied.ids.threats?.["drowned-choir"]],
      picture_ids: [applied.ids.pictures?.["harbour-map"]],
      // The passage leaves its book out, so it takes the document's
      // only book.
      passage_book: "main",
      passage_section: "the-harbour-at-dusk",
    });

    // "The bell tower" follows it in the same chapter, its fields left
    // at the format's empty defaults and carrying no links, naming its
    // book.
    const bellTower = scenes.find(
      (row: { id: string }) => row.id === applied.ids.scenes?.["bell-tower"]
    );
    expect(bellTower).toMatchObject({
      chapter_id: applied.ids.chapters?.["arrival"],
      sort_order: 1,
      title: "The bell tower",
      opening: "",
      stakes: "",
      intent: "",
      win_outcome: "",
      lose_outcome: "",
      skip_outcome: "",
      notes: "",
      npc_ids: [],
      place_ids: [],
      handout_ids: [],
      threat_ids: [],
      picture_ids: [],
      passage_book: "main",
      passage_section: "rumours",
    });

    // The apply deleted its staging as it committed.
    expect(
      await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId)
    ).toEqual([]);
  });

  it("stores a scene's passage against the adventure's only stored book when the document has no books", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure(
      "Apply Passage Stored Book"
    );

    // The adventure already holds its source book, as an earlier
    // import left it; the document arriving now carries no books.
    const { error: bookError } = await creator.client
      .from("playset_books")
      .insert({
        playset_id: playsetId,
        key: "source",
        title: "The Source",
        sort_order: 0,
        size_bytes: 64,
      })
      .select("id")
      .single();
    expect(bookError).toBeNull();

    await signSingletonInAs(creator);
    const stagingId = await stageDocument(
      playsetId,
      minimalPrepared({
        books: [],
        chapters: [
          chapterOf("opening", [
            bareScene("the-quay", {
              passage: { section: "the-quay" },
            }),
          ]),
        ],
      })
    );
    const applied = await applyStagedDocument({ playsetId, stagingId });

    const scenes = await readAsAdmin(
      cfg,
      "playset_scenes",
      "playset_id",
      playsetId
    );
    expect(scenes).toHaveLength(1);
    expect(scenes[0]).toMatchObject({
      id: applied.ids.scenes?.["the-quay"],
      passage_book: "source",
      passage_section: "the-quay",
    });
  });

  it("links an existing NPC and an existing library picture of the same adventure by id", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure(
      "Apply Scene Existing Links"
    );
    // An earlier apply of the fixture's places, NPCs and pictures
    // leaves Brother Anselm and his portrait stored in the adventure.
    const firstPrepared = await fixturePrepared(creator, playsetId);
    await signSingletonInAs(creator);
    const firstStagingId = await stageDocument(playsetId, {
      ...firstPrepared,
      handouts: [],
      threats: [],
      chapters: [],
    });
    const firstApplied = await applyStagedDocument({
      playsetId,
      stagingId: firstStagingId,
    });
    const existingNpcId = firstApplied.ids.npcs?.["anselm"];
    const existingPictureId = firstApplied.ids.pictures?.["anselm"];
    expect(existingNpcId).toBeTruthy();
    expect(existingPictureId).toBeTruthy();

    // The next document links them by id, the way Spec 3's breakdown
    // links an NPC and a library picture already in the adventure.
    const secondStagingId = await stageDocument(
      playsetId,
      minimalPrepared({
        books: [{ key: "main", title: "The Drowned Bell", sections: [] }],
        chapters: [
          chapterOf("later", [
            bareScene("the-visit", {
              title: "The visit",
              npcs: [{ id: existingNpcId as string }],
              pictures: [{ id: existingPictureId as string }],
              passage: { book: "main", section: "the-harbour-at-dusk" },
            }),
          ]),
        ],
      })
    );
    const secondApplied = await applyStagedDocument({
      playsetId,
      stagingId: secondStagingId,
    });

    const scenes = await readAsAdmin(
      cfg,
      "playset_scenes",
      "playset_id",
      playsetId
    );
    expect(scenes).toHaveLength(1);
    expect(scenes[0]).toMatchObject({
      id: secondApplied.ids.scenes?.["the-visit"],
      npc_ids: [existingNpcId],
      picture_ids: [existingPictureId],
    });
  });

  it("fails a scene whose link or passage names nothing here, with its key and field, and writes nothing", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpAdventure(
      "Apply Bad Scene Link"
    );
    await signSingletonInAs(creator);

    async function applyAndCatch(
      document: PreparedDocument
    ): Promise<{ code?: string; message: string }> {
      const stagingId = await stageDocument(playsetId, document);
      const failure = await applyStagedDocument({ playsetId, stagingId }).then(
        () => null,
        (error: unknown) => error as { code?: string; message: string }
      );
      if (!failure) throw new Error("the apply should have been refused");
      // The staging survives a refusal, for the browser to discard.
      expect(
        await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId)
      ).not.toEqual([]);
      await discardStaging(stagingId).catch(() => {});
      return failure;
    }

    const badLink = await applyAndCatch(
      minimalPrepared({
        books: [{ key: "main", title: "The Drowned Bell", sections: [] }],
        chapters: [
          chapterOf("arrival", [
            bareScene("harbour", {
              title: "The harbour at dusk",
              npcs: ["otto-b"],
              passage: { book: "main", section: "the-harbour-at-dusk" },
            }),
          ]),
        ],
      })
    );
    expect(badLink.code).toBe("23514");
    expect(badLink.message).toMatch(
      /scenes "harbour": npcs reference "otto-b" does not resolve in this adventure/
    );

    // A passage naming a book nothing has, in a document carrying no
    // books and leaving the adventure with none stored, is refused
    // the same way.
    const badPassage = await applyAndCatch(
      minimalPrepared({
        books: [],
        chapters: [
          chapterOf("arrival", [
            bareScene("harbour", {
              title: "The harbour at dusk",
              passage: { book: "gone", section: "the-harbour-at-dusk" },
            }),
          ]),
        ],
      })
    );
    expect(badPassage.code).toBe("23514");
    expect(badPassage.message).toMatch(
      /scenes "harbour": passage book "gone" does not resolve in this adventure/
    );

    // Nothing was written by either refused document: no chapter, no
    // scene, and the header's name is the one the adventure already
    // had.
    expect(
      await readAsAdmin(cfg, "playset_chapters", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_scenes", "playset_id", playsetId)
    ).toEqual([]);
    const [playset] = await readAsAdmin(cfg, "playsets", "id", playsetId);
    expect(playset?.name).toBe("Apply Bad Scene Link");
  });
});
