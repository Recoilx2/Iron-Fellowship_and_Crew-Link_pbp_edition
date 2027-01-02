import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// An adventure's story order is the database's (#839's review; the
// chapter half is #884's): the browser used to send the position it had
// read when a form opened or a page loaded, so two creators editing one
// adventure at once clobbered each other's order, re-inserted a scene
// someone had deleted, and re-created an edited row that was gone. One
// migration adds the functions that place rows instead, and the browser
// modules call them through RPC; the live tests prove the behaviour.
const orderFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_adventure_story_order_functions.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_adventure_story_order_functions.sql migration (#839)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, orderFile()), "utf8");

const FUNCTIONS = [
  "append_playset_scene",
  "move_playset_scene",
  "reorder_playset_scenes",
  "delete_playset_scene",
  "append_playset_chapter",
  "reorder_playset_chapters",
  "delete_playset_chapter",
];

describe("adventure story order functions migration (#839)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the chapters and scenes tables", () => {
    assert.match(orderFile(), /^\d{14}_adventure_story_order_functions\.sql$/);
    const stamp = orderFile().slice(0, 14);
    assert.ok(
      stamp > "20270301120000",
      `${orderFile()} would run before the chapters and scenes tables`
    );
    assert.ok(
      stamp > "20270302220000",
      `${orderFile()} would run before the migrations already applied after it`
    );
  });

  it("defines one function per write that places rows, and none takes a position from the caller", () => {
    const sql = text();
    for (const name of FUNCTIONS) {
      assert.match(
        sql,
        new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\s*\\(`, "i"),
        `no ${name} function`
      );
    }
    // A position is never a parameter: it is read from the chapter's own
    // rows (last plus one) or from the caller's order in a reorder.
    assert.doesNotMatch(
      sql,
      /p_sort_order/i,
      "a function takes a position from the caller"
    );
    assert.match(
      sql,
      /MAX\(s\.sort_order\) \+ 1/,
      "no append reads the chapter's last position"
    );
    assert.match(
      sql,
      /MAX\(o\.sort_order\) \+ 1/,
      "no move reads its target chapter's last position"
    );
  });

  it("runs as the caller and locks the chapter row before it reads a position", () => {
    const sql = text();
    // Security invoker is the default: nothing here may elevate, so the
    // chapter and scene tables' creator-only RLS still decides.
    assert.doesNotMatch(
      sql,
      /SECURITY DEFINER/i,
      "a story order function elevates its privileges"
    );
    assert.equal(
      (sql.match(/SET search_path = ''/g) ?? []).length,
      FUNCTIONS.length,
      "a function does not pin its search_path"
    );
    // Two appends into one chapter at once queue behind the chapter row
    // lock, so they cannot read the same last position.
    assert.equal(
      (sql.match(/FOR UPDATE/g) ?? []).length,
      FUNCTIONS.length,
      "a write does not lock the row whose order it reads"
    );
    assert.match(
      sql,
      /FROM public\.playset_chapters c[\s\S]{0,200}FOR UPDATE/,
      "the scene writes do not lock their chapter"
    );
    assert.match(
      sql,
      /FROM public\.playsets p[\s\S]{0,200}FOR UPDATE/,
      "the chapter writes do not lock their adventure"
    );
    // A move locks the chapter it leaves as well as the one it enters,
    // in id order, so it cannot land inside that chapter's reorder.
    assert.match(
      sql,
      /c\.id IN \(from_chapter, p_chapter_id\)\s+ORDER BY c\.id\s+FOR UPDATE/,
      "a move does not lock the chapter it leaves"
    );
    // Both scene writes that read a chapter before locking it write
    // against the chapter they read: a scene moved in between leaves
    // them with nothing to do, so they look again instead of writing
    // under a lock they do not hold.
    assert.match(
      sql,
      /AND s\.chapter_id = from_chapter;\s+GET DIAGNOSTICS moved = ROW_COUNT/,
      "a move does not re-check the chapter it read"
    );
    assert.match(
      sql,
      /AND s\.chapter_id = chapter;\s+GET DIAGNOSTICS removed = ROW_COUNT/,
      "a scene delete does not re-check the chapter it read"
    );
  });

  it("refuses a reorder that is not the chapter's own list, and renumbers densely in one statement", () => {
    const sql = text();
    // A scene deleted, added or moved by someone else leaves a stale
    // list: the reorder refuses with SQLSTATE 40001 before writing, so
    // nothing is put back and the section reloads.
    assert.match(
      sql,
      /the chapter''s scenes changed since the page loaded[\s\S]{0,60}ERRCODE = '40001'/,
      "the scene reorder does not refuse a stale list distinctly"
    );
    assert.match(
      sql,
      /the adventure''s chapters changed since the page loaded[\s\S]{0,60}ERRCODE = '40001'/,
      "the chapter reorder does not refuse a stale list distinctly"
    );
    for (const table of ["playset_scenes", "playset_chapters"]) {
      assert.match(
        sql,
        new RegExp(
          `UPDATE public\\.${table}[\\s\\S]{0,400}FROM unnest\\(p_ordered_ids\\) WITH ORDINALITY`,
          "i"
        ),
        `the ${table} reorder does not apply every position in one statement`
      );
    }
    // Every held id exactly once, each named by the list, and an empty
    // chapter (an empty list) renumbers nothing rather than refusing.
    assert.match(
      sql,
      /wanted IS DISTINCT FROM held/,
      "a reorder does not require the whole list"
    );
    assert.match(
      sql,
      /SELECT count\(DISTINCT id\) FROM unnest\(p_ordered_ids\)/,
      "a reorder does not refuse a repeated id"
    );
    assert.match(
      sql,
      /WHERE NOT \(id = ANY\(held_ids\)\)/,
      "a reorder does not refuse an id that has left the list"
    );
    assert.equal(
      (sql.match(/IF wanted = 0 THEN\s+RETURN;/g) ?? []).length,
      2,
      "a reorder of an empty list does not return quietly"
    );
  });

  it("tells a caller apart what went wrong: a gone scene, a gone chapter, an id already there", () => {
    const sql = text();
    assert.match(
      sql,
      /ERRCODE = 'P0002'/,
      "a move of a scene that is gone is not refused distinctly"
    );
    assert.match(
      sql,
      /ERRCODE = '23503'/,
      "a write naming a chapter of another adventure is not refused distinctly"
    );
    // An append whose id is already there is the retried save: the
    // browser updates that row instead of adding a second.
    assert.match(
      sql,
      /INSERT INTO public\.playset_scene/,
      "the scene append does not insert"
    );
  });

  it("grants execute to signed-in callers only", () => {
    const sql = text();
    for (const name of FUNCTIONS) {
      assert.match(
        sql,
        new RegExp(
          `REVOKE EXECUTE ON FUNCTION public\\.${name}[\\s\\S]{0,120}FROM PUBLIC, anon`
        ),
        `signed-out callers are not revoked from ${name}`
      );
      assert.match(
        sql,
        new RegExp(
          `GRANT EXECUTE ON FUNCTION public\\.${name}[\\s\\S]{0,120}TO authenticated`
        ),
        `signed-in callers are not granted ${name}`
      );
    }
  });
});
