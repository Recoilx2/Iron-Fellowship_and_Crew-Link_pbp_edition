import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The apply's handouts (position 60) and threats (position 70)
// steps (#869, spec #708): handouts carry title, text, one picture
// (a picture key through #835's ids map or an existing { "id" }),
// and hidden by default; threats carry name, rank (dangerous by
// default), description, menace ticks (0 to 40), a picture list,
// hidden by default, and their GM details row (goal, whenFull,
// notes). This static test pins the file name, the steps'
// positions and invoker settings, the grants and the picture and
// content checks; the live test proves the apply itself.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_apply_handouts_threats.sql")
  );
  assert.equal(files.length, 1, "expected one *_apply_handouts_threats.sql");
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

describe("apply handouts and threats migration (#869)", () => {
  it("is named 20270301200000_apply_handouts_threats.sql and sorts after the migrations it waits on", () => {
    assert.equal(applyFile(), "20270301200000_apply_handouts_threats.sql");
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      // The one transactional apply (#824) whose step list this
      // extends, the pictures step (#835) whose ids map its picture
      // references resolve through, and the handout (#816) and
      // threat (#817) tables themselves.
      "20270301170000_apply_adventure_document.sql",
      "20270301180000_apply_pictures.sql",
      "20270301090000_handouts.sql",
      "20270301100000_threats.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("registers the handouts step at 60 and the threats step at 70", () => {
    const sql = text();
    for (const [position, kind, fn] of [
      [60, "handouts", "apply_document_handouts"],
      [70, "threats", "apply_document_threats"],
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
    for (const [name, list] of [
      ["apply_document_handouts", "handouts"],
      ["apply_document_threats", "threats"],
    ]) {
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
      assert.match(
        section,
        new RegExp(`document -> '${list}'`),
        `${name} does not read the document's ${list} list`
      );
      assert.match(section, /ERRCODE = '23514'/i);
    }
  });

  it("the handouts step writes title, text, picture and the hidden flag, hidden by default", () => {
    const section = functionSection(text(), "private.apply_document_handouts");
    for (const column of [
      "title",
      "text",
      "picture_id",
      "shared_with_players",
    ]) {
      assert.ok(
        section.includes(column),
        `the handouts step does not write ${column}`
      );
    }
    for (const field of ["title", "text", "picture", "hidden"]) {
      assert.ok(
        section.includes(field),
        `the handouts step does not read the document field ${field}`
      );
    }
    assert.ok(
      /v_hidden := true/i.test(section),
      "hidden does not default to true"
    );
    assert.ok(
      /INSERT INTO public\.playset_handouts/i.test(section),
      "the handouts step does not add playset_handouts records"
    );
    assert.ok(
      /jsonb_set\(ids, ARRAY\['handouts', v_key\]/i.test(section),
      "the ids map does not gain each handout key's record id"
    );
  });

  it("a handout with neither text nor picture fails, and a bad picture reference fails naming handouts, its key and picture", () => {
    const section = functionSection(text(), "private.apply_document_handouts");
    assert.ok(
      /char_length\(trim\(v_text\)\) = 0 AND v_picture_id IS NULL/i.test(
        section
      ) && /handouts "%": text or picture is required/i.test(section),
      "a handout with neither text nor picture is not refused"
    );
    assert.ok(
      /handouts "%": picture reference/i.test(section),
      "a bad picture reference does not fail naming handouts, the key and picture"
    );
    assert.ok(
      /ids -> 'pictures'/i.test(section),
      "picture keys do not resolve through the pictures ids map"
    );
    assert.ok(
      /FROM public\.playset_pictures[\s\S]*?playset_id = pid/i.test(section),
      "an existing picture id is not checked against this adventure"
    );
  });

  it("the threats step writes every field and the GM details row, hidden and dangerous by default", () => {
    const section = functionSection(text(), "private.apply_document_threats");
    for (const column of [
      "name",
      "rank",
      "menace_ticks",
      "description",
      "picture_ids",
      "shared_with_players",
    ]) {
      assert.ok(
        section.includes(column),
        `the threats step does not write ${column}`
      );
    }
    for (const field of [
      "name",
      "rank",
      "description",
      "menaceTicks",
      "pictures",
      "hidden",
      "goal",
      "whenFull",
      "notes",
    ]) {
      assert.ok(
        section.includes(field),
        `the threats step does not read the document field ${field}`
      );
    }
    assert.ok(
      /v_hidden := true/i.test(section),
      "hidden does not default to true"
    );
    assert.ok(
      /v_rank := 'dangerous'/i.test(section),
      "rank does not default to dangerous"
    );
    assert.ok(
      /INSERT INTO public\.playset_threats/i.test(section),
      "the threats step does not add playset_threats records"
    );
    assert.ok(
      /INSERT INTO public\.playset_threat_gm_details/i.test(section),
      "the threats step does not write the GM details row"
    );
    for (const column of ["goal", "when_full", "notes"]) {
      assert.ok(
        section.includes(column),
        `the GM details row does not write ${column}`
      );
    }
    assert.ok(
      /jsonb_set\(ids, ARRAY\['threats', v_key\]/i.test(section),
      "the ids map does not gain each threat key's record id"
    );
  });

  it("menace ticks are fenced to 0 to 40 and picture references resolve in this adventure", () => {
    const section = functionSection(text(), "private.apply_document_threats");
    assert.ok(
      /\(v_item ->> 'menaceTicks'\)::numeric < 0[\s\S]*?\(v_item ->> 'menaceTicks'\)::numeric > 40/i.test(
        section
      ),
      "menace ticks outside 0 to 40 are not refused"
    );
    assert.ok(
      /threats "%": pictures reference/i.test(section),
      "a bad threat picture reference does not fail naming threats, the key and pictures"
    );
    assert.ok(
      /ids -> 'pictures'/i.test(section),
      "threat picture keys do not resolve through the pictures ids map"
    );
  });

  it("grants execution to signed-in users only, never anon or PUBLIC", () => {
    const sql = text();
    for (const name of [
      "apply_document_handouts",
      "apply_document_threats",
    ]) {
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
