// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type {
  PictureFileFacts,
  UploadPicturesOptions,
  UploadPicturesResult,
} from "api-calls/storage/uploadPictures";
import type { ApplyAdventureDocumentResult } from "./applyAdventureDocument";
import { prepareDocument } from "./prepareAdventureDocument";
import {
  importFailureText,
  importPackage,
  readPackage,
  type ImportPackageDeps,
} from "./importPackage";

// Seam under test: the package import pipeline's public behaviour
// (#871) — a package's files with their paths go through the reader
// and the checks, and Import creates the adventure, prepares,
// stages and applies it in one call; or the problems come back
// together and nothing is created. Only the boundaries are faked:
// the adventure calls (create, stage, discard, apply, delete), the
// ruleset catalogue and the picture upload; the reader, the checks,
// the book splitter and the note converters are the real ones, so
// the fixture's document and files run for real.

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

function fixtureFile(path: string): Blob {
  const bytes = readFileSync(join(FIXTURE, path));
  return new Blob([bytes]);
}

function fixtureFiles(): Map<string, Blob> {
  const files = new Map<string, Blob>();
  for (const path of FILE_PATHS) {
    files.set(path, fixtureFile(path));
  }
  return files;
}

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

/** A faked picture upload that stores every file it is given. */
function fakeUpload() {
  return vi.fn(
    async (options: UploadPicturesOptions): Promise<UploadPicturesResult> => {
      const uploaded = options.files.map(fakeFacts);
      uploaded.forEach((facts, index) =>
        options.onProgress?.({
          done: index + 1,
          total: uploaded.length,
          failures: 0,
        })
      );
      return { uploaded, failed: [] };
    }
  );
}

const APPLIED: ApplyAdventureDocumentResult = {
  counts: { places: 2, npcs: 2, chapters: 2, scenes: 2 },
  ids: { places: { saltmere: "place-1", abbey: "place-2" } },
};

/** Every boundary the pipeline calls, faked, with the apply as given. */
function fakeDeps(
  apply: ImportPackageDeps["apply"] = async () => APPLIED
): {
  deps: ImportPackageDeps;
  calls: string[];
  createAdventure: ReturnType<typeof vi.fn>;
  stage: ReturnType<typeof vi.fn>;
  discard: ReturnType<typeof vi.fn>;
  deleteLibraryFiles: ReturnType<typeof vi.fn>;
  deleteAdventure: ReturnType<typeof vi.fn>;
} {
  const calls: string[] = [];
  const createAdventure = vi.fn(async (name: string) => {
    calls.push(`create:${name}`);
    return { id: "playset-1" };
  });
  const stage = vi.fn(async (playsetId: string) => {
    calls.push(`stage:${playsetId}`);
    return "staging-1";
  });
  const discard = vi.fn(async (stagingId: string) => {
    calls.push(`discard:${stagingId}`);
  });
  const deleteLibraryFiles = vi.fn(async (playsetId: string) => {
    calls.push(`deleteLibraryFiles:${playsetId}`);
  });
  const deleteAdventure = vi.fn(async (playsetId: string) => {
    calls.push(`deleteAdventure:${playsetId}`);
  });
  const upload = fakeUpload();
  return {
    calls,
    createAdventure,
    stage,
    discard,
    deleteLibraryFiles,
    deleteAdventure,
    deps: {
      createAdventure,
      catalogue: async () => [{ id: "classic", name: "Ironsworn" }],
      prepare: (options) => prepareDocument({ ...options, upload }),
      stage,
      discard,
      apply,
      deleteLibraryFiles,
      deleteAdventure,
    },
  };
}

describe("readPackage (#871)", () => {
  it("reads the fixture through the reader and the checks, and summarises every kind it holds", async () => {
    const result = await readPackage({ files: fixtureFiles() });

    expect("problems" in result).toBe(false);
    if ("problems" in result) return;
    expect(result.document.adventure.name).toBe("The Drowned Bell");
    expect(result.warnings).toEqual([]);
    expect(result.summary.name).toBe("The Drowned Bell");
    // Every kind the fixture holds is counted, and nothing else.
    expect(
      Object.fromEntries(
        result.summary.counts.map((entry) => [entry.kind, entry.count])
      )
    ).toEqual({
      books: 1,
      pictures: 3,
      places: 2,
      npcs: 2,
      lore: 2,
      tables: 2,
      handouts: 2,
      threats: 2,
      chapters: 2,
      scenes: 2,
    });
  });

  it("reports a scene's missing NPC by file, item and field, and creates nothing", async () => {
    const files = fixtureFiles();
    const manifest = JSON.parse(readFileSync(join(FIXTURE, "adventure.json"), "utf8"));
    manifest.chapters[0].scenes[0].npcs = ["nobody"];
    files.set("adventure.json", new Blob([JSON.stringify(manifest)]));

    const result = await readPackage({ files });

    if (!("problems" in result)) {
      throw new Error("the broken scene's reference was not reported");
    }
    expect(result.problems).toEqual([
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): npcs names "nobody", but no NPC has that key.',
    ]);
  });
});

describe("importPackage (#871)", () => {
  it("creates the adventure, prepares the document, stages it and applies it in one call", async () => {
    const { deps, calls, stage } = fakeDeps();
    const onProgress = vi.fn();

    const result = await importPackage({
      files: fixtureFiles(),
      onProgress,
      deps,
    });

    expect(result).toMatchObject({ playsetId: "playset-1", counts: APPLIED.counts });
    expect(calls).toEqual(["create:The Drowned Bell", "stage:playset-1"]);
    // The staged document is the prepared one: every picture uploaded
    // and stored under the new adventure, the book split into sections.
    const prepared = stage.mock.calls[0]?.[1];
    expect(prepared.pictures).toHaveLength(3);
    expect(prepared.books[0].sections.length).toBeGreaterThan(1);
    // Progress reports the picture upload as it goes, then the
    // staging and the apply, so the dialog can show one line
    // throughout.
    const phases = onProgress.mock.calls.map((call) => call[0].phase);
    expect(phases.at(-1)).toBe("applying");
    expect(phases.at(-2)).toBe("staging");
    const pictureProgress = onProgress.mock.calls
      .map((call) => call[0])
      .filter((progress) => progress.phase === "pictures");
    expect(pictureProgress.at(-1)).toEqual({
      phase: "pictures",
      done: 3,
      total: 3,
    });
  });

  it("discards the staging, deletes the library files and the adventure when the apply fails after creation, and shows only the generic message", async () => {
    const failure = new Error("apply refused: threats \"drowned-choir\"");
    const { deps, calls } = fakeDeps(async () => {
      throw failure;
    });

    const thrown = await importPackage({
      files: fixtureFiles(),
      deps,
    }).catch((error: unknown) => error);

    // The cleanup runs in the ticket's order, and the adventure the
    // import made is not left behind.
    expect(calls).toEqual([
      "create:The Drowned Bell",
      "stage:playset-1",
      "discard:staging-1",
      "deleteLibraryFiles:playset-1",
      "deleteAdventure:playset-1",
    ]);
    // The user sees the generic message with its "ref:" code, never
    // the refusal's own words.
    const shown = importFailureText(thrown);
    expect(shown).toMatch(
      /^Failed to import the adventure\. \(ref: [0-9A-Z]{6}\)$/
    );
    expect(shown).not.toContain("drowned-choir");
  });
});
