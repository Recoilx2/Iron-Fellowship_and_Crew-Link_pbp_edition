import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const testsDir = join(dirname(fileURLToPath(import.meta.url)));
const repoDir = join(testsDir, "..", "..");
const srcDir = join(repoDir, "src");

// The Note document module (ticket #430): the one place browser code may
// query a note's saved copy — the contents tables and the world row's
// description column. Two delegation files belong to it as well: they
// are the saved-copy followers the module delegates to for character/
// campaign notes (listenToNoteContent) and for world item notes
// (listenToWorldNoteContent in worldNotes), and the module's own bulk
// read is the only other contents query. Table-name constants may stay
// where they are defined; only queries count.
const MODULE = "api-calls/notes/noteDocument.ts";
const CONTENTS_DELEGATES = new Set([
  MODULE,
  "api-calls/notes/listenToNoteContent.ts",
  "api-calls/world/worldNotes.ts",
]);

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");
}

function findOffences(text, relPath) {
  const codeText = stripComments(text);
  const offences = [];

  if (!CONTENTS_DELEGATES.has(relPath)) {
    const contentsQuery =
      /\.from\(\s*(?:[A-Za-z_]*NOTE_CONTENTS_TABLE|["'`][^"'`]*_note_contents["'`])\s*\)/g;
    for (const match of codeText.matchAll(contentsQuery)) {
      offences.push(
        `${relPath}: queries a note contents table (${match[0]}) outside the Note document module`
      );
    }
  }

  // The world row's description column is a note saved copy too. Selects
  // that name the column and writes that carry it count as queries on
  // it; loading the whole world row (`select("*")`, whose mapping decodes
  // the description) does not, and neither do updates built from mapped
  // columns, which cannot carry the description.
  const queriesWorlds =
    codeText.includes("WORLDS_TABLE") ||
    /\.from\(\s*["'`]worlds["'`]\s*\)/.test(codeText);
  if (queriesWorlds && relPath !== MODULE) {
    const descriptionSelect =
      /\.select\(\s*["'`][^"'`]*\bdescription\b[^"'`]*["'`]\s*\)/g;
    for (const match of codeText.matchAll(descriptionSelect)) {
      offences.push(
        `${relPath}: selects a world description column (${match[0]}) outside the Note document module`
      );
    }
    const descriptionWrite =
      /\.(?:update|upsert)\(\s*\{[^}]*\bdescription(?:\s*:|\s*[,}])/g;
    for (const match of codeText.matchAll(descriptionWrite)) {
      offences.push(
        `${relPath}: writes a world description column (${match[0]}) outside the Note document module`
      );
    }
  }

  return offences;
}

function srcFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return srcFiles(full);
    if (!/\.(ts|tsx)$/.test(entry.name)) return [];
    if (/\.(test|spec)\.[tj]sx?$/.test(entry.name)) return [];
    return [full];
  });
}

function scanSrc() {
  return srcFiles(srcDir).flatMap((file) =>
    findOffences(
      readFileSync(file, "utf8"),
      relative(srcDir, file).split("\\").join("/")
    )
  );
}

describe("note saved copies stay behind the Note document module (#430)", () => {
  it("passes on today's tree", () => {
    const offences = scanSrc();
    assert.deepEqual(
      offences,
      [],
      `browser queries on note saved copies outside the Note document module:\n${offences.join("\n")}`
    );
  });

  it("fails, naming the file, on a fixture that writes a note contents table outside the module", () => {
    const fixture = readFileSync(
      join(testsDir, "fixtures", "unsafeNoteSave.fixture.ts"),
      "utf8"
    );
    const offences = findOffences(fixture, "api-calls/example/unsafeNoteSave.ts");
    assert.ok(
      offences.length >= 2,
      `expected the scanner to catch the fixture's saved-copy writes, got: ${JSON.stringify(offences)}`
    );
    assert.ok(
      offences.every((offence) =>
        offence.startsWith("api-calls/example/unsafeNoteSave.ts")
      ),
      `offences must name the offending file, got: ${JSON.stringify(offences)}`
    );
  });
});
