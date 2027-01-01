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
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";
import { splitBook } from "../../../supabase/functions/shared/bookSplitter.ts";
import type { PreparedDocument } from "../../../supabase/functions/shared/preparedDocument.ts";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader.ts";
import { applyStagedDocument } from "./applyAdventureDocument";
import { discardStaging, stageDocument } from "./stageAdventureDocument";

const config = liveStackConfig();

// Seam under test: the one transactional apply through the real
// client (#824) — the fixture's header, lore and tables land in
// one call with both notes, a bad table rolls everything back
// naming tables/key/rows and leaves the staging to discard, a
// picture reference by existing id resolves only within the same
// adventure, and only the creator may apply. They skip without a
// stack, like every other live test.
describe.skipIf(!config)("applying a staged adventure document", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    for (const playsetId of playsetIds) {
      const { data } = await adminClient(cfg).storage
        .from("picture-library")
        .list(`playsets/${playsetId}`, { limit: 100 });
      const paths = (data ?? [])
        .filter((entry) => entry.id)
        .map((entry) => `playsets/${playsetId}/${entry.name}`);
      if (paths.length > 0) {
        await adminClient(cfg).storage
          .from("picture-library")
          .remove(paths)
          .catch(() => {});
      }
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

  async function setUpPeople(label: string) {
    const creator = await createPerson(cfg, "creator");
    const outsider = await createPerson(cfg, "outsider");
    people.push(creator, outsider);
    const playsetId = await insertPlaysetAs(creator, label, playsetIds);
    return { creator, outsider, playsetId };
  }

  const FIXTURE = new URL(
    "../../../supabase/tests/fixtures/the-drowned-bell/",
    import.meta.url
  );
  const noteContent = (markdown: string) =>
    Buffer.from(markdown, "utf8").toString("base64");

  /** The #807 fixture as a prepared document, as the staging test builds it. */
  function fixturePrepared(playsetId: string): PreparedDocument {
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
    const document = result.document;
    const bookText = readFileSync(new URL("books/main.md", FIXTURE), "utf8");
    const { sections } = splitBook(bookText, {
      title: document.books[0]?.title ?? "The Drowned Bell",
    });
    return {
      formatVersion: 1,
      generator: document.generator,
      adventure: document.adventure,
      books: [
        {
          key: document.books[0]?.key ?? "main",
          title: document.books[0]?.title ?? "The Drowned Bell",
          sections,
        },
      ],
      pictures: document.pictures.map((picture) => ({
        key: picture.key,
        caption: picture.caption,
        tags: picture.tags,
        kind: picture.kind,
        hidden: picture.hidden,
        storageName: `playsets/${playsetId}/${"a".repeat(64)}.jpg`,
        previewName: null,
        digest: "a".repeat(64),
        originalFileName: picture.file,
        packagePath: picture.file,
        mimeType: "image/jpeg",
        sizeBytes: 1234,
        width: null,
        height: null,
      })),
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
      lore: document.lore.map((entry) => {
        const { text, gmNotes, ...rest } = entry;
        return {
          ...rest,
          publicNoteContent: noteContent(text),
          gmNoteContent: noteContent(gmNotes),
        };
      }),
      tables: document.tables,
      handouts: document.handouts,
      threats: document.threats,
      chapters: document.chapters,
    };
  }

  /** A small prepared document holding only what a test varies. */
  function minimalPrepared(
    overrides: Partial<PreparedDocument> = {}
  ): PreparedDocument {
    return {
      formatVersion: 1,
      adventure: {
        name: "Applied Adventure",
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

  async function stagedDocumentAs(
    person: LivePerson,
    stagingId: string
  ): Promise<PreparedDocument | null> {
    const { data, error } = await person.client.rpc("staged_document", {
      p_staging_id: stagingId,
    });
    expect(error).toBeNull();
    return data as PreparedDocument | null;
  }

  it("applies the fixture's header, lore and tables and deletes the staging", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpPeople("Apply Adventure");
    const prepared = fixturePrepared(playsetId);
    prepared.adventure.contentFilter = {
      presetId: "coastal",
      lines: ["No graphic gore."],
    };
    // The fixture's three pictures share one stored file (one
    // digest): uploaded first, as the apply's pictures step (#835)
    // requires the files to already be in the adventure's folder.
    const { error: uploadError } = await creator.client.storage
      .from("picture-library")
      .upload(
        `playsets/${playsetId}/${"a".repeat(64)}.jpg`,
        new File([new Uint8Array([255, 216, 255, 224, 0, 16])], "bell.jpg", {
          type: "image/jpeg",
        }),
        { contentType: "image/jpeg", upsert: false }
      );
    expect(uploadError).toBeNull();
    await signSingletonInAs(creator);
    const stagingId = await stageDocument(playsetId, prepared);

    const result = await applyStagedDocument({ playsetId, stagingId });

    // The fixture holds two places and two NPCs as well (#836): its
    // places step writes them, and its NPCs name the harbour-map and
    // portrait picture records the pictures step made. It holds two
    // handouts and two threats too, which their own steps write (#869),
    // and two chapters, which theirs writes (#870); the scenes nest in
    // those chapters, so the apply's top-level scenes count is 0. The
    // books step (#837) writes the fixture's one book.
    expect(result.counts).toEqual({
      pictures: 3,
      places: 2,
      npcs: 2,
      lore: 2,
      tables: 2,
      handouts: 2,
      threats: 2,
      chapters: 2,
      scenes: 0,
      books: 1,
    });
    expect(Object.keys(result.ids.lore ?? {}).sort()).toEqual([
      "drowned-bell",
      "tide-ledger",
    ]);
    expect(Object.keys(result.ids.tables ?? {}).sort()).toEqual([
      "coast-weather",
      "omen",
    ]);

    const [playset] = await readAsAdmin(cfg, "playsets", "id", playsetId);
    expect(playset?.name).toBe("The Drowned Bell");
    expect(playset?.description).toBe(
      "A coastal mystery for two to four players."
    );
    expect(playset?.introduction).toBe(
      "The bell of Saltmere Abbey has rung beneath the waves for three nights."
    );
    expect(playset?.suggested_ruleset_id).toBe("classic");
    expect(playset?.use_setting_truths).toBe(true);
    expect(playset?.content_filter).toEqual({
      presetId: "coastal",
      lines: ["No graphic gore."],
    });

    const loreRows = await readAsAdmin(
      cfg,
      "playset_lore",
      "playset_id",
      playsetId
    );
    expect(loreRows).toHaveLength(2);
    const bell = loreRows.find(
      (row: { id: string }) => row.id === result.ids.lore?.["drowned-bell"]
    );
    expect(bell?.name).toBe("The Drowned Bell");
    expect(bell?.tags).toEqual(["bell", "saltmere"]);
    expect(bell?.shared_with_players).toBe(false);
    expect(bell?.image_filenames).toEqual([
      `playsets/${playsetId}/${"a".repeat(64)}.jpg`,
    ]);
    const ledger = loreRows.find(
      (row: { id: string }) => row.id === result.ids.lore?.["tide-ledger"]
    );
    expect(ledger?.shared_with_players).toBe(false);
    expect(ledger?.image_filenames).toEqual([]);

    const notes = await readAsAdmin(cfg, "playset_notes", "lore_id", bell.id);
    expect(notes).toHaveLength(2);
    const preparedBell = prepared.lore.find(
      (entry) => entry.key === "drowned-bell"
    );
    for (const note of notes) {
      const contents = await readAsAdmin(
        cfg,
        "playset_note_contents",
        "note_id",
        note.id
      );
      expect(contents).toHaveLength(1);
      expect(contents[0]?.content).toBe(
        note.gm_only
          ? preparedBell?.gmNoteContent
          : preparedBell?.publicNoteContent
      );
    }

    const tableRows = await readAsAdmin(
      cfg,
      "playset_random_tables",
      "playset_id",
      playsetId
    );
    expect(tableRows).toHaveLength(2);
    const weather = tableRows.find(
      (row: { id: string }) =>
        row.id === result.ids.tables?.["coast-weather"]
    );
    expect(weather?.shared_with_players).toBe(true);
    expect(weather?.die_size).toBe(6);
    expect(weather?.rows).toEqual([
      { low: 1, high: 3, result: "Fog off the water" },
      { low: 4, high: 5, result: "Driving rain" },
      { low: 6, high: 6, result: "A squall from the north" },
    ]);
    const omen = tableRows.find(
      (row: { id: string }) => row.id === result.ids.tables?.["omen"]
    );
    expect(omen?.shared_with_players).toBe(false);
    expect(omen?.die_size).toBe(100);

    // The apply deleted its staging as it committed.
    expect(
      await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId)
    ).toEqual([]);
    expect(await stagedDocumentAs(creator, stagingId)).toBeNull();
  });

  it("a table whose rows leave a gap rolls back everything, names tables/key/rows, and leaves the staging to discard", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpPeople("Gap Adventure");
    const prepared = minimalPrepared({
      lore: [
        {
          key: "bell",
          name: "The Bell",
          tags: [],
          pictures: [],
          hidden: true,
          publicNoteContent: noteContent("Public text."),
          gmNoteContent: noteContent("GM text."),
        },
      ],
      tables: [
        {
          key: "omen",
          name: "Omen",
          die: 100,
          gmOnly: true,
          rows: [{ low: 1, high: 1, result: "Nothing stirs." }],
        },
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
      /tables "omen": rows/
    );

    const [playset] = await readAsAdmin(cfg, "playsets", "id", playsetId);
    expect(playset?.name).toBe("Gap Adventure");
    expect(
      await readAsAdmin(cfg, "playset_lore", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_random_tables", "playset_id", playsetId)
    ).toEqual([]);
    // The staging survived the rollback; discarding it leaves nothing.
    expect(
      (await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId))
        .length
    ).toBeGreaterThan(0);
    await discardStaging(stagingId);
    expect(
      await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId)
    ).toEqual([]);
  });

  it("a picture reference by existing id resolves in the same adventure and fails naming another adventure's", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpPeople("Picture Ref Adventure");
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Other Adventure",
      playsetIds
    );

    async function insertPictureAs(
      ownerPlaysetId: string,
      digest: string
    ): Promise<{ id: string; storageName: string }> {
      const storageName = `playsets/${ownerPlaysetId}/${digest}.jpg`;
      const { data, error } = await creator.client
        .from("playset_pictures")
        .insert({
          playset_id: ownerPlaysetId,
          storage_name: storageName,
          digest,
          original_file_name: "picture.jpg",
          mime_type: "image/jpeg",
          size_bytes: 10,
        })
        .select("id")
        .single();
      if (error) throw error;
      return { id: data.id as string, storageName };
    }

    const own = await insertPictureAs(playsetId, "b".repeat(64));
    const other = await insertPictureAs(otherPlaysetId, "c".repeat(64));

    const loreWith = (pictureId: string) =>
      minimalPrepared({
        lore: [
          {
            key: "bell",
            name: "The Bell",
            tags: [],
            pictures: [{ id: pictureId }],
            hidden: true,
            publicNoteContent: noteContent("Public text."),
            gmNoteContent: noteContent("GM text."),
          },
        ],
      });

    // Header fields the document omits keep their current values:
    // seed a suggestion and a filter the minimal document does not
    // carry, and both must survive its apply.
    const { error: seedError } = await creator.client
      .from("playsets")
      .update({
        suggested_ruleset_id: "classic",
        content_filter: { presetId: "keep" },
      })
      .eq("id", playsetId);
    expect(seedError).toBeNull();

    await signSingletonInAs(creator);
    const ownStaging = await stageDocument(
      playsetId,
      loreWith(own.id)
    );
    const applied = await applyStagedDocument({
      playsetId,
      stagingId: ownStaging,
    });
    const [seeded] = await readAsAdmin(cfg, "playsets", "id", playsetId);
    expect(seeded?.suggested_ruleset_id).toBe("classic");
    expect(seeded?.content_filter).toEqual({ presetId: "keep" });
    expect(applied.counts).toEqual({
      pictures: 0,
      places: 0,
      npcs: 0,
      lore: 1,
      tables: 0,
      handouts: 0,
      threats: 0,
      chapters: 0,
      scenes: 0,
      books: 0,
    });
    const [bell] = await readAsAdmin(
      cfg,
      "playset_lore",
      "id",
      applied.ids.lore?.["bell"] ?? ""
    );
    expect(bell?.image_filenames).toEqual([own.storageName]);

    const otherStaging = await stageDocument(
      playsetId,
      loreWith(other.id)
    );
    const failure: unknown = await applyStagedDocument({
      playsetId,
      stagingId: otherStaging,
    }).then(
      () => null,
      (error: unknown) => error
    );
    expect(failure).toMatchObject({ code: "23514" });
    expect((failure as { message: string }).message).toMatch(
      /lore "bell": pictures/
    );
    expect(
      await readAsAdmin(cfg, "playset_lore", "playset_id", playsetId)
    ).toHaveLength(1);
  });

  it("only the creator may apply; anyone else is refused with nothing written", { timeout: 120000 }, async () => {
    const { creator, outsider, playsetId } = await setUpPeople(
      "Creator Only Adventure"
    );
    const prepared = minimalPrepared({
      lore: [
        {
          key: "bell",
          name: "The Bell",
          tags: [],
          pictures: [],
          hidden: true,
          publicNoteContent: noteContent("Public text."),
          gmNoteContent: noteContent("GM text."),
        },
      ],
    });
    await signSingletonInAs(creator);
    const stagingId = await stageDocument(playsetId, prepared);

    const refused = await outsider.client.rpc("apply_adventure_document", {
      p_playset_id: playsetId,
      p_staging_id: stagingId,
    });
    expect(refused.error?.code).toBe("42501");
    expect(
      await readAsAdmin(cfg, "playset_lore", "playset_id", playsetId)
    ).toEqual([]);
    const [playset] = await readAsAdmin(cfg, "playsets", "id", playsetId);
    expect(playset?.name).toBe("Creator Only Adventure");
    // The staging survived the refused apply.
    expect(await stagedDocumentAs(creator, stagingId)).toEqual(prepared);
  });
});
