// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import { decodeNoteContent } from "api-calls/notes/noteContent";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import type {
  PictureFileFacts,
  UploadPicturesOptions,
  UploadPicturesResult,
} from "api-calls/storage/uploadPictures";
import type { AdventureDocument } from "../../../supabase/functions/shared/adventureDocument.ts";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader.ts";

import { prepareDocument } from "./prepareAdventureDocument";

// Seam under test: the prepare step's public behaviour (#825) — a
// checked package document plus its files becomes the prepared
// document the staging writer takes. Only the boundaries are faked:
// the picture upload (one function) and the ruleset catalogue (a
// plain entry list); the book splitter and the note converters are
// the real ones, so the fixture's sections and note round trips run
// for real.

// The jsdom environment rewrites import.meta.url's base, so the
// fixture is found from the working directory instead.
const FIXTURE = join(
  process.cwd(),
  "supabase/tests/fixtures/the-drowned-bell"
);
const FILE_PATHS = [
  "adventure.json",
  "books/main.md",
  "pictures/saltmere-harbour.jpg",
  "pictures/brother-anselm.png",
  "pictures/letter-from-the-abbot.jpg",
];

function fixtureDocument(): AdventureDocument {
  const manifestText = readFileSync(join(FIXTURE, "adventure.json"), "utf8");
  const result = readPackageManifest({
    manifestPath: "adventure.json",
    manifestText,
    filePaths: FILE_PATHS,
  });
  if ("problems" in result) throw new Error(result.problems.join("; "));
  return result.document;
}

function fixtureFiles(): Map<string, File> {
  const files = new Map<string, File>();
  for (const path of FILE_PATHS) {
    if (path === "adventure.json") continue;
    const bytes = readFileSync(join(FIXTURE, path));
    const name = path.split("/").pop() ?? path;
    files.set(path, new File([bytes], name));
  }
  return files;
}

const CATALOGUE: RulesetCatalogueEntry[] = [
  {
    id: "classic",
    name: "Ironsworn",
    source: "built-in",
    hasRow: true,
    creator: null,
  },
  {
    id: "starforged",
    name: "Starforged",
    source: "built-in",
    hasRow: true,
    creator: null,
  },
];

function fakeFacts(entry: { file: File; path: string }): PictureFileFacts {
  const base = entry.path.split("/").pop() ?? entry.path;
  const digest = `digest-${base.replace(/\.[^.]+$/, "")}`;
  return {
    storageName: `${digest}.jpg`,
    previewName: `${digest}-preview.jpg`,
    digest,
    type: "image/jpeg",
    size: entry.file.size,
    width: 800,
    height: 600,
    originalName: entry.file.name,
    path: entry.path,
  };
}

/** A faked upload: succeeds for every file except `failPath`. */
function fakeUpload(failPath?: string) {
  return vi.fn(
    async (options: UploadPicturesOptions): Promise<UploadPicturesResult> => {
      const uploaded: PictureFileFacts[] = [];
      const failed: UploadPicturesResult["failed"] = [];
      let done = 0;
      for (const entry of options.files) {
        if (entry.path === failPath) {
          failed.push({
            path: entry.path,
            reason: `${entry.path}: storage boom`,
          });
        } else {
          uploaded.push(fakeFacts(entry));
        }
        done += 1;
        options.onProgress?.({
          done,
          total: options.files.length,
          failures: failed.length,
        });
      }
      return { uploaded, failed };
    }
  );
}

describe("prepareDocument (#825)", () => {
  it("prepares the fixture: stored picture facts, book sections with keys, and note content for every place, NPC and lore entry", async () => {
    const upload = fakeUpload();
    const onProgress = vi.fn();
    const harbourSize = fixtureFiles().get(
      "pictures/saltmere-harbour.jpg"
    )?.size;

    const { prepared, warnings, failedPictures } = await prepareDocument({
      playsetId: "playset-1",
      document: fixtureDocument(),
      files: fixtureFiles(),
      catalogue: CATALOGUE,
      upload,
      onProgress,
    });

    expect(failedPictures).toEqual([]);
    expect(warnings).toEqual([]);

    // Pictures: every named file uploaded once, facts stored under
    // the adventure's folder, document details kept.
    expect(upload).toHaveBeenCalledTimes(1);
    const uploadOptions = upload.mock.calls[0]?.[0];
    // The apply's pictures step reads the file in the picture-library
    // bucket, so that is where the upload puts it (#1375).
    expect(uploadOptions?.bucket).toBe("picture-library");
    expect(uploadOptions?.folder).toBe("playsets/playset-1");
    expect(uploadOptions?.files.map((entry) => entry.path)).toEqual([
      "pictures/saltmere-harbour.jpg",
      "pictures/brother-anselm.png",
      "pictures/letter-from-the-abbot.jpg",
    ]);
    expect(onProgress).toHaveBeenLastCalledWith({
      done: 3,
      total: 3,
      failures: 0,
    });

    expect(prepared.pictures).toHaveLength(3);
    expect(prepared.pictures[0]).toEqual({
      key: "harbour-map",
      caption: "Saltmere harbour at low tide",
      tags: ["harbour", "map"],
      kind: "map",
      hidden: true,
      storageName: "playsets/playset-1/digest-saltmere-harbour.jpg",
      previewName: "playsets/playset-1/digest-saltmere-harbour-preview.jpg",
      digest: "digest-saltmere-harbour",
      originalFileName: "saltmere-harbour.jpg",
      packagePath: "pictures/saltmere-harbour.jpg",
      mimeType: "image/jpeg",
      sizeBytes: harbourSize,
      width: 800,
      height: 600,
    });
    // Books: split into sections with their keys.
    expect(prepared.books).toHaveLength(1);
    expect(prepared.books[0]?.key).toBe("main");
    expect(prepared.books[0]?.title).toBe("The Drowned Bell");
    expect(
      prepared.books[0]?.sections.map((section) => section.key)
    ).toEqual([
      "the-drowned-bell",
      "the-harbour-at-dusk",
      "rumours",
      "the-bell-tower",
    ]);

    // Notes: note content instead of Markdown, for every place, NPC
    // and lore entry.
    expect(prepared.places).toHaveLength(2);
    expect(prepared.npcs).toHaveLength(2);
    expect(prepared.lore).toHaveLength(2);
    for (const place of prepared.places) {
      expect(place).not.toHaveProperty("description");
      expect(place).not.toHaveProperty("gmNotes");
      expect(typeof place.publicNoteContent).toBe("string");
      expect(typeof place.gmNoteContent).toBe("string");
    }
    for (const npc of prepared.npcs) {
      expect(npc).not.toHaveProperty("description");
      expect(npc).not.toHaveProperty("gmNotes");
      expect(typeof npc.publicNoteContent).toBe("string");
      expect(typeof npc.gmNoteContent).toBe("string");
    }
    for (const entry of prepared.lore) {
      expect(entry).not.toHaveProperty("text");
      expect(entry).not.toHaveProperty("gmNotes");
      expect(typeof entry.publicNoteContent).toBe("string");
      expect(typeof entry.gmNoteContent).toBe("string");
    }

    // Untouched parts carry over.
    expect(prepared.formatVersion).toBe(1);
    expect(prepared.adventure.name).toBe("The Drowned Bell");
    expect(prepared.tables).toHaveLength(2);
    expect(prepared.chapters).toHaveLength(2);
  });

  it("converts each note back to the same Markdown", async () => {
    const document = fixtureDocument();

    const { prepared } = await prepareDocument({
      playsetId: "playset-1",
      document,
      files: fixtureFiles(),
      catalogue: CATALOGUE,
      upload: fakeUpload(),
    });

    const roundTrip = (content: string) =>
      yjsUpdateToMarkdown(decodeNoteContent(content));

    // The harbour's description, named in the ticket.
    const harbour = prepared.places.find((place) => place.key === "saltmere");
    const harbourOriginal = document.places.find(
      (place) => place.key === "saltmere"
    );
    expect(harbour).toBeDefined();
    expect(roundTrip(harbour?.publicNoteContent ?? "")).toBe(
      harbourOriginal?.description
    );

    prepared.places.forEach((place, index) => {
      expect(roundTrip(place.publicNoteContent)).toBe(
        document.places[index]?.description
      );
      expect(roundTrip(place.gmNoteContent)).toBe(
        document.places[index]?.gmNotes
      );
    });
    prepared.npcs.forEach((npc, index) => {
      expect(roundTrip(npc.publicNoteContent)).toBe(
        document.npcs[index]?.description
      );
      expect(roundTrip(npc.gmNoteContent)).toBe(document.npcs[index]?.gmNotes);
    });
    prepared.lore.forEach((entry, index) => {
      expect(roundTrip(entry.publicNoteContent)).toBe(
        document.lore[index]?.text
      );
      expect(roundTrip(entry.gmNoteContent)).toBe(
        document.lore[index]?.gmNotes
      );
    });
  });

  it("resolves a suggested ruleset by id, then by name", async () => {
    const byId = await prepareDocument({
      playsetId: "playset-1",
      document: fixtureDocument(),
      files: fixtureFiles(),
      catalogue: CATALOGUE,
      upload: fakeUpload(),
    });
    expect(byId.prepared.adventure.suggestedRuleset).toEqual({
      id: "classic",
      name: "Ironsworn",
    });
    expect(byId.warnings).toEqual([]);

    const named = fixtureDocument();
    named.adventure = {
      ...named.adventure,
      suggestedRuleset: { id: "no-such-id", name: "Starforged" },
    };
    const byName = await prepareDocument({
      playsetId: "playset-1",
      document: named,
      files: fixtureFiles(),
      catalogue: CATALOGUE,
      upload: fakeUpload(),
    });
    expect(byName.prepared.adventure.suggestedRuleset).toEqual({
      id: "starforged",
      name: "Starforged",
    });
    expect(byName.warnings).toEqual([]);

    // The id wins over the name when they disagree.
    const disagreed = fixtureDocument();
    disagreed.adventure = {
      ...disagreed.adventure,
      suggestedRuleset: { id: "starforged", name: "Ironsworn" },
    };
    const byIdFirst = await prepareDocument({
      playsetId: "playset-1",
      document: disagreed,
      files: fixtureFiles(),
      catalogue: CATALOGUE,
      upload: fakeUpload(),
    });
    expect(byIdFirst.prepared.adventure.suggestedRuleset).toEqual({
      id: "starforged",
      name: "Starforged",
    });
  });

  it("suggests no ruleset and warns for an unknown one", async () => {
    const document = fixtureDocument();
    document.adventure = {
      ...document.adventure,
      suggestedRuleset: { name: "Saltmere rules" },
    };

    const { prepared, warnings } = await prepareDocument({
      playsetId: "playset-1",
      document,
      files: fixtureFiles(),
      catalogue: CATALOGUE,
      upload: fakeUpload(),
    });

    expect(prepared.adventure.suggestedRuleset).toBeUndefined();
    expect(warnings).toEqual([
      "This package suggests the ruleset 'Saltmere rules', which isn't on this server.",
    ]);
  });

  it("returns a failed picture by path without stopping the others", async () => {
    const failPath = "pictures/brother-anselm.png";

    const { prepared, failedPictures } = await prepareDocument({
      playsetId: "playset-1",
      document: fixtureDocument(),
      files: fixtureFiles(),
      catalogue: CATALOGUE,
      upload: fakeUpload(failPath),
    });

    expect(failedPictures).toEqual([
      { path: failPath, reason: `${failPath}: storage boom` },
    ]);
    expect(prepared.pictures.map((picture) => picture.key)).toEqual([
      "harbour-map",
      "abbot-letter",
    ]);
  });

  it("returns a missing picture file by path and accepts files as a record", async () => {
    const files: Record<string, File> = {};
    for (const [path, file] of fixtureFiles()) {
      if (path !== "pictures/brother-anselm.png") files[path] = file;
    }

    const { prepared, failedPictures } = await prepareDocument({
      playsetId: "playset-1",
      document: fixtureDocument(),
      files,
      catalogue: CATALOGUE,
      upload: fakeUpload(),
    });

    expect(failedPictures).toEqual([
      {
        path: "pictures/brother-anselm.png",
        reason:
          "pictures/brother-anselm.png: the file pictures/brother-anselm.png is not in the package.",
      },
    ]);
    expect(prepared.pictures.map((picture) => picture.key)).toEqual([
      "harbour-map",
      "abbot-letter",
    ]);
    expect(prepared.books[0]?.sections).toHaveLength(4);
  });

  it("warns about book splitter problems instead of dropping them", async () => {
    const files = fixtureFiles();
    files.set(
      "books/main.md",
      new File(["# One {#dup}\n\nx\n\n# Two {#dup}\n"], "main.md")
    );

    const { warnings } = await prepareDocument({
      playsetId: "playset-1",
      document: fixtureDocument(),
      files,
      catalogue: CATALOGUE,
      upload: fakeUpload(),
    });

    expect(warnings).toEqual([
      'books/main.md: Duplicate section key "dup" on lines 1 and 5.',
    ]);
  });
});
