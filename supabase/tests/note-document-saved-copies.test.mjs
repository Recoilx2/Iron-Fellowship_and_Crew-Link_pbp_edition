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
// description column. Two delegation files belong to it as well, but
// only their saved-copy follower functions are exempt (ticket #469):
// listenToNoteContent for character/campaign notes and
// listenToWorldNoteContent in worldNotes for world item notes. A
// contents query anywhere else in those files counts. The module's own
// bulk read is the only other contents query. Table-name constants may
// stay where they are defined; only queries count.
const MODULE = "api-calls/notes/noteDocument.ts";
const FOLLOWER_FUNCTION_BY_FILE = new Map([
  ["api-calls/notes/listenToNoteContent.ts", "listenToNoteContent"],
  ["api-calls/world/worldNotes.ts", "listenToWorldNoteContent"],
]);

// The [start, end] brace range of a named function's body, or null when
// the file has no such function. The scanner strips comments first;
// strings in these files carry no braces, so counting is enough here.
function functionBodyRange(text, name) {
  const header = new RegExp(`function\\s+${name}\\s*\\(`).exec(text);
  if (!header) {
    return null;
  }
  const open = text.indexOf("{", header.index);
  if (open < 0) {
    return null;
  }
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    if (text[index] === "{") {
      depth += 1;
    } else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return [open, index];
      }
    }
  }
  return null;
}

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

  if (relPath !== MODULE) {
    const follower = FOLLOWER_FUNCTION_BY_FILE.get(relPath);
    const followerRange = follower
      ? functionBodyRange(codeText, follower)
      : null;
    const contentsQuery =
      /\.from\(\s*(?:[A-Za-z_]*NOTE_CONTENTS_TABLE|["'`][^"'`]*_note_contents["'`])\s*\)/g;
    for (const match of codeText.matchAll(contentsQuery)) {
      if (
        followerRange &&
        match.index > followerRange[0] &&
        match.index < followerRange[1]
      ) {
        continue;
      }
      offences.push(
        `${relPath}: queries a note contents table (${match[0]}) outside the Note document module`
      );
    }
  }

  // The world row's description column is a note saved copy too, and
  // only the module reads or decodes it (ticket #469). Selects that
  // name the column, writes that carry it and decodes of it count as
  // queries on it outside the module. Loading the whole world row
  // (`select("*")`) for its other columns does not count, and neither
  // does handing a row's saved description to the module's seed helper
  // (`worldDescriptionSeedBytes`), which is the module decoding it;
  // nor do updates built from mapped columns, which cannot carry the
  // description.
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
  // A decode of something named "description" is a saved-copy decode
  // wherever it appears: unlike the selects above it needs no worlds
  // query in the same file to be one, so it is not gated on that.
  if (relPath !== MODULE) {
    const descriptionDecode = /\b(?:decode[A-Za-z]*|atob)\s*\((?:[^)]*)\bdescription\b/g;
    for (const match of codeText.matchAll(descriptionDecode)) {
      offences.push(
        `${relPath}: decodes a world description column (${match[0]}) outside the Note document module`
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
  return srcFiles(srcDir)
    // Test-support modules are test code, like the *.live.test.ts
    // files the scanner already skips: the playset live harness
    // seeds saved copies at insert time, standing in for the
    // builder/import write. App code stays scanned.
    .filter((file) =>
      !relative(srcDir, file).split("\\").join("/").startsWith("api-calls/testing/")
    )
    .flatMap((file) =>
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

  it("fails, naming the file, on decoding a world description outside the module", () => {
    const decodeOutsideModule =
      "export function map(row) { return decodeNoteContent(row.description); }";
    const offences = findOffences(
      decodeOutsideModule,
      "api-calls/world/_getRef.ts"
    );
    assert.ok(
      offences.length >= 1,
      `expected the scanner to catch a description decode outside the module, got: ${JSON.stringify(offences)}`
    );
    assert.ok(
      offences.every((offence) =>
        offence.startsWith("api-calls/world/_getRef.ts")
      ),
      `offences must name the offending file, got: ${JSON.stringify(offences)}`
    );

    const viaModule =
      "export function map(row) { return worldDescriptionSeedBytes(row.description); }";
    assert.deepEqual(
      findOffences(viaModule, "api-calls/world/_getRef.ts"),
      [],
      "handing the saved description to the module's seed helper is not a decode outside the module"
    );
  });

  it("exempts only the follower functions, not their whole files", () => {
    const cases = [
      {
        file: "api-calls/world/worldNotes.ts",
        inside:
          "export function listenToWorldNoteContent(noteId) { return client.from(WORLD_NOTE_CONTENTS_TABLE).select('*'); }",
        outside:
          "export function writeWorldNoteContents(client) { return client.from(WORLD_NOTE_CONTENTS_TABLE).upsert({}); }\n" +
          "export function listenToWorldNoteContent(noteId) { return null; }",
      },
      {
        file: "api-calls/notes/listenToNoteContent.ts",
        inside:
          "export function listenToNoteContent() { return client.from(CHARACTER_NOTE_CONTENTS_TABLE).select('*'); }",
        outside:
          "export function writeCharacterNoteContents(client) { return client.from(CHARACTER_NOTE_CONTENTS_TABLE).upsert({}); }\n" +
          "export function listenToNoteContent() { return null; }",
      },
    ];
    for (const { file, inside, outside } of cases) {
      assert.deepEqual(
        findOffences(inside, file),
        [],
        `${file}: a contents query inside its follower function must be exempt`
      );
      const offences = findOffences(outside, file);
      assert.ok(
        offences.length >= 1 &&
          offences.every((offence) => offence.startsWith(file)),
        `${file}: a contents query outside its follower function must be caught and named, got: ${JSON.stringify(offences)}`
      );
    }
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
