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
import {
  discardStaging,
  stageDocument,
  STAGING_REQUEST_CAP_BYTES,
} from "./stageAdventureDocument";

const config = liveStackConfig();

// Seam under test: staging a prepared document through the real
// client (#823) — the fixture stages in several parts under a low
// cap and the assembler returns it whole with the oversize section
// joined; starting a staging deletes day-old stagings only,
// discarding deletes, and another user can do neither; and one
// request at the real cap passes the gateway. They skip without a
// stack, like every other live test.
describe.skipIf(!config)("staging an adventure document end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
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

  /** The #807 fixture as a prepared document, plus one 200 KB section. */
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
          sections: sections.map((section, index) =>
            index === 1
              ? {
                  ...section,
                  markdown: section.markdown + "x".repeat(200_000),
                }
              : section
          ),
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

  it("stages the fixture in several parts under a low cap and assembles it whole", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpPeople("Staged Adventure");
    const prepared = fixturePrepared(playsetId);
    await signSingletonInAs(creator);

    const stagingId = await stageDocument(playsetId, prepared, {
      cap: 64 * 1024,
    });

    const parts = await readAsAdmin(
      cfg,
      "playset_stagings",
      "staging_id",
      stagingId
    );
    expect(parts.length).toBeGreaterThan(3);

    const assembled = await stagedDocumentAs(creator, stagingId);
    expect(assembled).toEqual(prepared);
    expect(assembled?.books[0]?.sections[1]?.markdown).toBe(
      prepared.books[0]?.sections[1]?.markdown
    );
  });

  it("begin deletes day-old stagings only, discard deletes, and another user can do neither", { timeout: 120000 }, async () => {
    const { creator, outsider, playsetId } = await setUpPeople(
      "Staging Rules Adventure"
    );
    const prepared = fixturePrepared(playsetId);
    await signSingletonInAs(creator);
    const oldStagingId = await stageDocument(playsetId, prepared, {
      cap: 64 * 1024,
    });
    const { error: ageError } = await adminClient(cfg)
      .from("playset_stagings")
      .update({
        created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .eq("staging_id", oldStagingId);
    expect(ageError).toBeNull();

    // Beginning a new staging deletes the day-old one and keeps newer.
    const stagingId = await stageDocument(playsetId, prepared, {
      cap: 64 * 1024,
    });
    expect(
      await readAsAdmin(cfg, "playset_stagings", "staging_id", oldStagingId)
    ).toEqual([]);
    expect(
      (await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId))
        .length
    ).toBeGreaterThan(0);

    // Another user gets nothing back, can write nothing, cannot begin
    // or discard, and the staging survives their discard attempt.
    expect(await stagedDocumentAs(outsider, stagingId)).toBeNull();
    const { error: writeError } = await outsider.client
      .from("playset_stagings")
      .insert({
        staging_id: stagingId,
        playset_id: playsetId,
        part_number: 999,
        kind: "items",
        content: { kind: "items" },
      });
    expect(writeError).not.toBeNull();
    const begun = await outsider.client.rpc("begin_adventure_staging", {
      p_playset_id: playsetId,
    });
    expect(begun.error?.code).toBe("42501");
    await signSingletonInAs(outsider);
    await discardStaging(stagingId);
    await signSingletonOut();
    expect(await stagedDocumentAs(creator, stagingId)).toEqual(prepared);

    // The creator's discard deletes it.
    await signSingletonInAs(creator);
    await discardStaging(stagingId);
    expect(await stagedDocumentAs(creator, stagingId)).toBeNull();
  });

  it("a request at the real cap passes the gateway", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpPeople("Gateway Cap Adventure");
    const { data: stagingId, error: beginError } = await creator.client.rpc(
      "begin_adventure_staging",
      { p_playset_id: playsetId }
    );
    expect(beginError).toBeNull();
    if (typeof stagingId !== "string") {
      throw new Error("begin_adventure_staging returned no staging id");
    }

    const rowFor = (padding: string) => ({
      staging_id: stagingId,
      playset_id: playsetId,
      part_number: 0,
      kind: "items",
      content: { kind: "items", padding },
    });
    const overhead = JSON.stringify(rowFor("")).length;
    const padding = "x".repeat(STAGING_REQUEST_CAP_BYTES - overhead);
    const row = rowFor(padding);
    const requestBytes = new TextEncoder().encode(
      JSON.stringify(row)
    ).length;
    expect(requestBytes).toBe(STAGING_REQUEST_CAP_BYTES);

    const { error } = await creator.client
      .from("playset_stagings")
      .insert(row);
    console.log(
      `gateway cap request: ${requestBytes} bytes, error: ${error?.message ?? "none"}`
    );
    expect(error).toBeNull();
  });
});
