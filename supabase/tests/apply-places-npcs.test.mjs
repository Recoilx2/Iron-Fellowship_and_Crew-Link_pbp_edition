import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The apply's places and NPC steps (#836, spec #708): the two
// existing kinds with the most references, added to the ordered step
// list (#824) at the positions the start copy already uses, without
// re-creating the apply. This static test pins the file's place in
// the migration order, the steps' positions and invoker settings, the
// grants, and that the steps reuse Spec 1's shared item write rather
// than copying it; the live test proves the apply itself.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_apply_places_npcs.sql")
  );
  assert.equal(files.length, 1, "expected one *_apply_places_npcs.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, applyFile()), "utf8");

const functionSection = (sql, qualifiedName) => {
  const plain = sql.indexOf(`CREATE FUNCTION ${qualifiedName}`);
  const replaced = sql.indexOf(`CREATE OR REPLACE FUNCTION ${qualifiedName}`);
  const start = plain >= 0 ? plain : replaced;
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const marker =
    plain >= 0
      ? `CREATE FUNCTION ${qualifiedName}`
      : `CREATE OR REPLACE FUNCTION ${qualifiedName}`;
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("apply places and NPCs migration (#836)", () => {
  it("is named 20270301190000_apply_places_npcs.sql and sorts after the migrations it waits on", () => {
    assert.equal(applyFile(), "20270301190000_apply_places_npcs.sql");
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      // The staging (#823) and the apply it extends (#824), the
      // pictures step whose keys this step resolves (#835), the item
      // picture references the picture lists write (#820), and
      // Spec 1's (#707) places, NPCs and shared item write/save.
      "20270301160000_adventure_staging.sql",
      "20270301170000_apply_adventure_document.sql",
      "20270301180000_apply_pictures.sql",
      "20270301130000_item_picture_refs.sql",
      "20261230000000_playset_locations.sql",
      "20270101000000_playset_npcs.sql",
      "20270120000000_playset_item_checks.sql",
      "20270120010000_save_playset_item.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("lists the places and NPCs steps at their copy-step positions, in order", () => {
    const sql = text();
    const rows =
      /INSERT INTO private\.adventure_apply_steps \(position, kind, function_name\) VALUES([\s\S]*?);/i.exec(
        sql
      );
    assert.ok(rows, "the apply step list is not extended");
    const entries = [
      ...rows[1].matchAll(/\(\s*(\d+)\s*,\s*'([a-z_]+)'\s*,\s*'([a-z_]+)'\s*\)/gi),
    ].map((m) => ({
      position: Number(m[1]),
      kind: m[2],
      fn: m[3],
    }));
    assert.deepEqual(entries, [
      { position: 20, kind: "places", fn: "apply_document_places" },
      { position: 30, kind: "npcs", fn: "apply_document_npcs" },
    ]);
    assert.ok(
      /ON CONFLICT \(position\) DO UPDATE/i.test(sql),
      "the step list rows are not upserted, so a re-run would fail"
    );
  });

  it("the places and NPCs steps are invoker steps returning the ids map, checking the caller", () => {
    const sql = text();
    for (const [name, list] of [
      ["apply_document_places", "places"],
      ["apply_document_npcs", "npcs"],
    ]) {
      const section = functionSection(sql, `private.${name}`);
      assert.match(
        section,
        /^\(\s*pid text,\s*document jsonb,\s*ids jsonb\s*\)\s*RETURNS jsonb\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
        `${name} is not an invoker (pid, document, ids) -> jsonb step`
      );
      assert.match(
        section,
        new RegExp(`document -> '${list}'`, "i"),
        `${name} does not read the document's ${list} list`
      );
      assert.match(
        section,
        /auth\.uid\(\)/i,
        `${name} does not spell out its caller check`
      );
      assert.match(
        section,
        /ERRCODE = '42501'/i,
        `${name} does not refuse a non-creator with 42501`
      );
      assert.match(
        section,
        /ERRCODE = '23514'/i,
        `${name} does not refuse a bad shape with 23514`
      );
      assert.ok(
        !/SECURITY DEFINER/i.test(section),
        `${name} must run with the caller's own access`
      );
      assert.match(
        section,
        /RETURN ids;/i,
        `${name} does not return the updated ids map`
      );
    }
  });

  it("the steps reuse Spec 1's shared item check and write instead of copying it", () => {
    const sql = text();
    for (const name of ["apply_document_places", "apply_document_npcs"]) {
      const section = functionSection(sql, `private.${name}`);
      // The shared private check and write carry no grants (#725), so
      // an invoker step reaches them through the one creator-only
      // wrapper that already reuses both: the hand save (#771). Hand
      // saves, the builder's apply and this apply then run one write.
      assert.match(
        section,
        /public\.save_playset_item\(\s*pid::uuid\s*,\s*\w+\s*\)/i,
        `${name} does not reach the shared item write through the hand save`
      );
      for (const copy of [
        /INSERT INTO public\.playset_locations/i,
        /INSERT INTO public\.playset_npcs/i,
        /INSERT INTO public\.playset_note_contents/i,
        /INSERT INTO public\.playset_note/i,
        /INSERT INTO public\.playset_location_gm_details/i,
        /INSERT INTO public\.playset_npc_gm_details/i,
      ]) {
        assert.ok(
          !copy.test(section),
          `${name} copies an item write the shared write already does`
        );
      }
    }
  });

  it("grants execution to signed-in users only: the steps, never anon or PUBLIC", () => {
    const sql = text();
    for (const name of ["apply_document_places", "apply_document_npcs"]) {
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
