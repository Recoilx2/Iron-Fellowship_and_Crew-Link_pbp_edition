import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The apply's chapters (position 80) and scenes (position 90)
// steps (#870, spec #708): a chapter carries its title, summary and
// order as the document lists them, and each scene nested in it
// carries its title, opening, stakes, intent, the three outcomes,
// its notes, its links to NPCs, places, handouts, threats and
// pictures (a key through the earlier steps' ids map, or an
// existing id of this adventure) and its source passage. This
// static test pins the file name, the steps' positions and invoker
// settings, the fields written, the passage's book resolution and
// the refusals; the live test proves the apply itself.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_apply_chapters_scenes.sql")
  );
  assert.equal(files.length, 1, "expected one *_apply_chapters_scenes.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, applyFile()), "utf8");

const functionSection = (sql, qualifiedName) => {
  const plain = sql.indexOf(`CREATE FUNCTION ${qualifiedName}`);
  const replaced = sql.indexOf(
    `CREATE OR REPLACE FUNCTION ${qualifiedName}`
  );
  const start = plain >= 0 ? plain : replaced;
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const marker =
    plain >= 0
      ? `CREATE FUNCTION ${qualifiedName}`
      : `CREATE OR REPLACE FUNCTION ${qualifiedName}`;
  const rest = sql.slice(start + marker.length);
  const next = rest.search(
    /CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./
  );
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("apply chapters and scenes migration (#870)", () => {
  it("is named 20270301210000_apply_chapters_scenes.sql and sorts after the migrations it waits on", () => {
    assert.equal(applyFile(), "20270301210000_apply_chapters_scenes.sql");
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      // The one transactional apply (#824) whose step list this
      // extends, the kinds scenes link to whose ids map their links
      // resolve through (#835, #836, #869), the chapter and scene
      // tables themselves (#819) and the stored books a passage with
      // no document books falls back to (#834).
      "20270301120000_chapters_scenes.sql",
      "20270301150000_adventure_books.sql",
      "20270301170000_apply_adventure_document.sql",
      "20270301180000_apply_pictures.sql",
      "20270301190000_apply_places_npcs.sql",
      "20270301200000_apply_handouts_threats.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("registers the chapters step at 80 and the scenes step at 90", () => {
    const sql = text();
    for (const [position, kind, fn] of [
      [80, "chapters", "apply_document_chapters"],
      [90, "scenes", "apply_document_scenes"],
    ]) {
      const rows = new RegExp(
        `INSERT INTO private\\.adventure_apply_steps \\(position, kind, function_name\\) VALUES[\\s\\S]*?\\(\\s*${position}\\s*,\\s*'${kind}'\\s*,\\s*'${fn}'\\s*\\)`,
        "i"
      );
      assert.ok(rows.test(sql), `the ${kind} step is not seeded at ${position}`);
    }
  });

  it("both steps are invoker steps returning the ids map, checking the caller from auth.uid()", () => {
    const sql = text();
    for (const name of ["apply_document_chapters", "apply_document_scenes"]) {
      const section = functionSection(sql, `private.${name}`);
      assert.match(
        section,
        /^\(\s*pid text,\s*document jsonb,\s*ids jsonb\s*\)\s*RETURNS jsonb\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
        `${name} is not an invoker (pid, document, ids) -> jsonb step`
      );
      assert.ok(
        !/SECURITY DEFINER/i.test(section),
        `${name} must run with the caller's own access`
      );
      assert.match(section, /auth\.uid\(\)/i);
      assert.ok(
        /p\.creator = v_uid[\s\S]*?ERRCODE = '42501'/i.test(section),
        `${name} does not refuse a non-creator with 42501`
      );
      assert.match(section, /ERRCODE = '23514'/i);
      assert.match(
        section,
        /document -> 'chapters'/,
        `${name} does not read the document's chapters`
      );
    }
  });

  it("the chapters step writes title, summary and the document order, and the ids map gains each chapter key", () => {
    const section = functionSection(text(), "private.apply_document_chapters");
    for (const column of ["playset_id", "title", "summary", "sort_order"]) {
      assert.ok(
        section.includes(column),
        `the chapters step does not write ${column}`
      );
    }
    for (const field of ["key", "title", "summary", "scenes"]) {
      assert.ok(
        section.includes(field),
        `the chapters step does not read the document field ${field}`
      );
    }
    assert.ok(
      /INSERT INTO public\.playset_chapters/i.test(section),
      "the chapters step does not add playset_chapters records"
    );
    assert.ok(
      /jsonb_set\(ids, ARRAY\['chapters', v_key\]/i.test(section),
      "the ids map does not gain each chapter key's record id"
    );
  });

  it("the scenes step writes every field of a scene, its order inside its chapter and its chapters' new id", () => {
    const section = functionSection(text(), "private.apply_document_scenes");
    for (const column of [
      "playset_id",
      "chapter_id",
      "sort_order",
      "title",
      "opening",
      "stakes",
      "intent",
      "win_outcome",
      "lose_outcome",
      "skip_outcome",
      "notes",
      "npc_ids",
      "place_ids",
      "handout_ids",
      "threat_ids",
      "picture_ids",
      "passage_book",
      "passage_section",
    ]) {
      assert.ok(
        section.includes(column),
        `the scenes step does not write ${column}`
      );
    }
    for (const field of [
      "title",
      "opening",
      "stakes",
      "intent",
      "outcomes",
      "notes",
      "npcs",
      "places",
      "handouts",
      "threats",
      "pictures",
      "passage",
    ]) {
      assert.ok(
        section.includes(field),
        `the scenes step does not read the scene field ${field}`
      );
    }
    for (const outcome of ["win", "lose", "skip"]) {
      assert.ok(
        section.includes(`'${outcome}'`),
        `the scenes step does not read the ${outcome} outcome`
      );
    }
    assert.ok(
      /INSERT INTO public\.playset_scenes/i.test(section),
      "the scenes step does not add playset_scenes records"
    );
    assert.ok(
      /jsonb_set\(ids, ARRAY\['scenes', v_key\]/i.test(section),
      "the ids map does not gain each scene key's record id"
    );
    assert.ok(
      /ids -> 'chapters' ->>/i.test(section),
      "a scene's chapter is not resolved through the chapters step's ids map"
    );
  });

  it("every scene link resolves by key through the ids map or by an existing id of this adventure", () => {
    const section = functionSection(text(), "private.apply_document_scenes");
    for (const [kind, table] of [
      ["npcs", "playset_npcs"],
      ["places", "playset_locations"],
      ["handouts", "playset_handouts"],
      ["threats", "playset_threats"],
      ["pictures", "playset_pictures"],
    ]) {
      assert.ok(
        section.includes(`'${kind}'`),
        `the scenes step does not read the scene's ${kind}`
      );
      assert.ok(
        new RegExp(`FROM public\\.${table}[\\s\\S]*?playset_id = pid`).test(section),
        `a ${kind} id is not checked against this adventure's ${table}`
      );
    }
    assert.ok(
      /ids -> v_kind ->>/i.test(section),
      "a link key is not resolved through the ids map"
    );
    assert.ok(
      /scenes "%": % reference % does not resolve in this adventure/i.test(
        section
      ),
      "a link resolving to nothing does not fail naming scenes, the scene's key and the field"
    );
  });

  it("the passage keeps its book key, taking the document's only book, or the adventure's only stored book when the document has none", () => {
    const section = functionSection(text(), "private.apply_document_scenes");
    assert.ok(
      /document -> 'books'/i.test(section),
      "the scenes step does not read the document's books"
    );
    assert.ok(
      /jsonb_array_length\(v_books\) = 1/i.test(section),
      "a passage leaving out the book does not take the document's only book"
    );
    assert.ok(
      /FROM public\.playset_books[\s\S]*?playset_id = pid/i.test(section),
      "a passage does not fall back to the adventure's stored books"
    );
    assert.ok(
      /passage section must be text/i.test(section),
      "a passage without a section is not refused"
    );
    assert.ok(
      /scenes "%": passage book "%" does not resolve in this adventure/i.test(
        section
      ),
      "a passage naming a book nothing has is not refused"
    );
  });

  it("grants execution to signed-in users only, never anon or PUBLIC", () => {
    const sql = text();
    for (const name of ["apply_document_chapters", "apply_document_scenes"]) {
      assert.match(
        sql,
        new RegExp(
          `REVOKE EXECUTE ON FUNCTION private\\.${name}\\(text, jsonb, jsonb\\) FROM PUBLIC, anon;\\s*GRANT EXECUTE ON FUNCTION private\\.${name}\\(text, jsonb, jsonb\\) TO authenticated`,
          "i"
        ),
        `${name} is not granted to signed-in users only`
      );
    }
    assert.ok(
      !/GRANT[^;]*\b(anon|PUBLIC)\b[^;]*ON FUNCTION/i.test(sql),
      "a function is granted to anon or PUBLIC"
    );
  });
});
