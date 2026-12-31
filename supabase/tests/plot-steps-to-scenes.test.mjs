import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Existing plot steps become scenes (#821, spec #708): each adventure
// and each world with plot steps gets one "Story" chapter holding one
// scene per step in order -- title to title, summary to intent and
// the GM-only details to notes. A done world step becomes a done
// scene with no outcome; every other world scene is upcoming. Ids are
// deterministic through the copy id helper (kinds 'chapter' and
// 'scene'), so running the private conversion again adds nothing and
// still keeps every plot step row (convert, never delete). The
// migration runs the conversion once; the public service-role wrapper
// exists only so live and browser tests can run it on seeded rows.
const conversionFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_plot_steps_to_scenes.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_plot_steps_to_scenes.sql migration (#821)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, conversionFile()), "utf8");

// The slice defining one function, from its CREATE FUNCTION line to
// the next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const marker = new RegExp(
    `CREATE (?:OR REPLACE )?FUNCTION ${qualifiedName.replaceAll(".", "\\.")}`
  );
  const found = sql.match(marker);
  assert.ok(found, `${qualifiedName} is not defined`);
  const rest = sql.slice(found.index + found[0].length);
  const next = rest.search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("plot steps to scenes migration (#821)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after chapters and scenes", () => {
    assert.equal(
      conversionFile(),
      "20270301140000_plot_steps_to_scenes.sql"
    );
    const stamp = conversionFile().slice(0, 14);
    assert.ok(
      stamp > "20270301120000",
      `${conversionFile()} would run before the chapters and scenes migration it converts into`
    );
  });

  it("converts every adventure's plot steps into one Story chapter after its chapters, one scene per step in order", () => {
    const sql = text();
    const section = functionSection(sql, "private.convert_plot_steps_to_scenes");
    assert.match(
      section,
      /INSERT INTO public\.playset_chapters \([^)]*playset_id[^)]*title[^)]*sort_order[\s\S]*?'Story'/i,
      "adventures get no Story chapter"
    );
    assert.match(
      section,
      /MAX\(src_chapter\.sort_order\)/i,
      "the Story chapter's order is not placed after the adventure's existing chapters"
    );
    assert.match(
      section,
      /private\.playset_copy_id\([^)]*'chapter'/i,
      "the Story chapter id is not deterministic through the copy id helper"
    );
    assert.match(
      section,
      /INSERT INTO public\.playset_scenes \([\s\S]*?private\.playset_copy_id\([^)]*'scene',\s*(?:src|step)\.id\)[\s\S]*?src\.title,[\s\S]*?src\.summary,[\s\S]*?src\.details/i,
      "adventure scenes do not carry the step's title, summary as intent and details as notes under a deterministic scene id"
    );
    assert.match(
      section,
      /src\.sort_order/i,
      "adventure scenes do not keep the steps' order"
    );
  });

  it("converts every world's plot steps into one Story chapter, a done step becoming a done scene with no outcome and the rest upcoming", () => {
    const sql = text();
    const section = functionSection(sql, "private.convert_plot_steps_to_scenes");
    assert.match(
      section,
      /INSERT INTO public\.world_chapters \([^)]*world_id[^)]*title[^)]*sort_order[\s\S]*?'Story'/i,
      "worlds get no Story chapter"
    );
    assert.match(
      section,
      /private\.playset_copy_id\(src\.world_id, 'chapter'/i,
      "the world Story chapter id is not deterministic through the copy id helper"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_scenes \([\s\S]*?private\.playset_copy_id\(src\.world_id, 'scene',\s*(?:src|step)\.id\)[\s\S]*?src\.title,[\s\S]*?src\.summary,[\s\S]*?src\.details/i,
      "world scenes do not carry the step's title, summary as intent and details as notes under a deterministic scene id"
    );
    assert.match(
      section,
      /CASE WHEN src\.done THEN 'done' ELSE 'upcoming' END/i,
      "a done world step does not become a done scene, the rest upcoming"
    );
    assert.match(
      section,
      /'none'/i,
      "converted world scenes do not start with no outcome"
    );
  });

  it("is idempotent: every conversion insert is an on-conflict-do-nothing against the deterministic ids", () => {
    const sql = text();
    const section = functionSection(sql, "private.convert_plot_steps_to_scenes");
    assert.equal(
      section.match(/ON CONFLICT \(id\) DO NOTHING/gi)?.length,
      4,
      "not every chapter and scene insert skips rows that are already there"
    );
  });

  it("keeps every plot step row: nothing is dropped or deleted from the plot step tables", () => {
    const sql = text();
    assert.ok(
      !/DROP TABLE[^;]*plot_steps/i.test(sql),
      "a plot step table is dropped"
    );
    assert.ok(
      !/DELETE FROM public\.(?:playset|world)_plot_steps/i.test(sql),
      "plot step rows are deleted"
    );
    assert.ok(
      !/ALTER TABLE public\.(?:playset|world)_plot_steps[^;]*DROP/i.test(sql),
      "a plot step column is dropped"
    );
  });

  it("defines the conversion as a private function taking no arguments, with an empty search path, no security definer and no grants", () => {
    const sql = text();
    const section = functionSection(sql, "private.convert_plot_steps_to_scenes");
    assert.match(
      section,
      /^\(\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SET search_path = ''/i,
      "the conversion does not take no arguments returning void with an empty search path"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the private conversion is a security definer; the wrapper owns that"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.convert_plot_steps_to_scenes\(\) FROM PUBLIC, anon, authenticated/i,
      "the private conversion function is not revoked from app roles"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.convert_plot_steps_to_scenes/i.test(sql),
      "the private conversion function is granted to an app role"
    );
  });

  it("defines the test wrapper in public, security definer with an empty search path, executable by the service role only, and says in the header it exists only for tests", () => {
    const sql = text();
    const section = functionSection(
      sql,
      "public.convert_plot_steps_to_scenes_for_tests"
    );
    assert.match(
      section,
      /^\(\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SECURITY DEFINER\s*SET search_path = ''/i,
      "the wrapper does not take no arguments returning void as a security definer with an empty search path"
    );
    assert.match(
      section,
      /private\.convert_plot_steps_to_scenes\(\)/i,
      "the wrapper does not run the private conversion"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.convert_plot_steps_to_scenes_for_tests\(\) FROM PUBLIC, anon, authenticated/i,
      "the wrapper is not revoked from PUBLIC, anon and signed-in users"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.convert_plot_steps_to_scenes_for_tests\(\) TO service_role/i,
      "the wrapper is not granted to the service role"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION public\.convert_plot_steps_to_scenes_for_tests\(\)[^;]*TO (?:anon|authenticated)/i.test(sql),
      "the wrapper is granted to an app role"
    );
    assert.match(
      sql.slice(0, sql.indexOf("BEGIN;")),
      /wrapper[^\n]*only[^\n]*(?:live|browser) tests/i,
      "the header does not say the wrapper exists only so live and browser tests can run the conversion"
    );
  });

  it("runs the conversion once when the migration itself runs", () => {
    const sql = text();
    const outsideFunctions = sql.replace(
      /CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?\$\$;(?=\s*(?:REVOKE|GRANT|CREATE|INSERT|BEGIN|COMMIT|SELECT|DROP|$))/gi,
      ""
    );
    assert.equal(
      outsideFunctions.match(
        /SELECT private\.convert_plot_steps_to_scenes\(\);/gi
      )?.length,
      1,
      "the migration does not run the conversion exactly once outside the wrapper"
    );
  });
});
