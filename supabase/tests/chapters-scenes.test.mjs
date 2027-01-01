import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Chapters and scenes (#819, spec #708): chapters hold scenes in
// adventures and campaigns, GM-only on both sides -- the adventure
// creator, and the world's GMs; no player ever reads a chapter or a
// scene, adventure or world. Deleting a chapter deletes its scenes
// (cascade). World scenes carry play state: a status (upcoming,
// in play or done; upcoming by default), an outcome (none, win,
// lose or skip; none by default), an outcome note and the stamp of
// when the current status began; several scenes may be in play at
// once, so nothing fences one scene in play per world. Scene links
// are ordered uuid arrays without foreign keys (NPCs, places,
// handouts, threats, pictures), dropped by the copy when they name
// nothing in the adventure; the source passage is a book key plus a
// section key (both optional), copied as is. The copy runs as steps
// 80 (chapters) and 90 (scenes) of the start step list (#799) with
// deterministic ids (kinds 'chapter' and 'scene'), every copied
// scene starting upcoming with no outcome, and both world tables
// register in the broadcast registry as GMs only (#800).
// The apply's chapters and scenes steps (#870) live in
// 20270301210000_apply_chapters_scenes.sql, which ends the same way:
// this is the table migration, so the step file is left out here.
const chaptersScenesFile = () => {
  const files = readdirSync(dir).filter(
    (f) => f.endsWith("_chapters_scenes.sql") && !f.includes("_apply_")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_chapters_scenes.sql migration (#819)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, chaptersScenesFile()), "utf8");

// The slice of the migration defining one table, from its CREATE TABLE
// line up to the next CREATE TABLE (or end of file).
const tableSection = (sql, table) => {
  const marker = `CREATE TABLE IF NOT EXISTS public.${table}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${table} is not created`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE TABLE IF NOT EXISTS (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

// The slice defining one function, from its CREATE FUNCTION line to the
// next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const marker = `CREATE FUNCTION ${qualifiedName}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

// One policy's own CREATE POLICY statement, up to its terminating
// semicolon, so a predicate can never be matched across into a
// following policy.
const policyBody = (sql, name) => {
  const match = sql.match(
    new RegExp(`CREATE POLICY "${name}"[\\s\\S]*?;`, "i")
  );
  assert.ok(match, `no CREATE POLICY named ${name}`);
  return match[0];
};

describe("chapters and scenes migration (#819)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after handouts and threats", () => {
    assert.equal(chaptersScenesFile(), "20270301120000_chapters_scenes.sql");
    const stamp = chaptersScenesFile().slice(0, 14);
    assert.ok(
      stamp > "20270301100000",
      `${chaptersScenesFile()} would run before the threats migration it remaps to`
    );
  });

  it("creates both chapter tables with title, Markdown summary and order, hanging off their parent", () => {
    const sql = text();
    for (const [table, parentRef] of [
      [
        "playset_chapters",
        /playset_id\s+text\s+NOT NULL\s+REFERENCES\s+public\.playsets\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i,
      ],
      [
        "world_chapters",
        /world_id\s+uuid\s+NOT NULL\s+REFERENCES\s+public\.worlds\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i,
      ],
    ]) {
      const section = tableSection(sql, table);
      assert.match(section, parentRef, `${table} does not hang off its parent`);
      assert.match(
        section,
        /title\s+text\s+NOT NULL/i,
        `${table} is missing its title`
      );
      assert.match(
        section,
        /summary\s+text\s+NOT NULL/i,
        `${table} is missing its Markdown summary`
      );
      assert.match(
        section,
        /sort_order\s+integer\s+NOT NULL/i,
        `${table} is missing its order`
      );
      assert.match(
        section,
        /created_at\s+timestamptz\s+NOT NULL\s+DEFAULT\s+now\(\)/i,
        `${table} is missing its creation time`
      );
      assert.match(
        section,
        /updated_at\s+timestamptz\s+NOT NULL\s+DEFAULT\s+now\(\)/i,
        `${table} is missing its update time`
      );
    }
    assert.match(
      sql,
      /playset_chapters_updated_at[\s\S]*?BEFORE UPDATE ON public\.playset_chapters[\s\S]*?handle_playset_updated_at/i,
      "playset chapters have no updated_at trigger"
    );
    assert.match(
      sql,
      /world_chapters_updated_at[\s\S]*?BEFORE UPDATE ON public\.world_chapters[\s\S]*?handle_world_updated_at/i,
      "world chapters have no updated_at trigger"
    );
  });

  it("creates both scene tables with chapter, order, Markdown fields, ordered link lists and an optional passage, and no play state on the adventure side", () => {
    const sql = text();
    for (const table of ["playset_scenes", "world_scenes"]) {
      const section = tableSection(sql, table);
      assert.match(
        section,
        /chapter_id\s+uuid\s+NOT NULL/i,
        `${table} does not hang off a chapter`
      );
      assert.match(
        section,
        /sort_order\s+integer\s+NOT NULL/i,
        `${table} is missing its order`
      );
      assert.match(
        section,
        /title\s+text\s+NOT NULL/i,
        `${table} is missing its title`
      );
      for (const field of [
        "opening",
        "stakes",
        "intent",
        "win_outcome",
        "lose_outcome",
        "skip_outcome",
        "notes",
      ]) {
        assert.match(
          section,
          new RegExp(`${field}\\s+text\\s+NOT NULL`, "i"),
          `${table} is missing its ${field}`
        );
      }
      for (const link of [
        "npc_ids",
        "place_ids",
        "handout_ids",
        "threat_ids",
        "picture_ids",
      ]) {
        assert.match(
          section,
          new RegExp(`${link}\\s+uuid\\[\\]\\s+NOT NULL\\s+DEFAULT\\s+'\\{\\}'`, "i"),
          `${table} is missing its ordered ${link} list`
        );
        // Link lists carry no foreign keys: the copy and the apply
        // drop what names nothing, as other item links do.
        assert.ok(
          !new RegExp(`${link}[^,\\n]*REFERENCES`, "i").test(section),
          `${table}.${link} carries a foreign key`
        );
      }
      assert.match(
        section,
        /passage_book\s+text\s+NULL/i,
        `${table} is missing its optional passage book key`
      );
      assert.match(
        section,
        /passage_section\s+text\s+NULL/i,
        `${table} is missing its optional passage section key`
      );
      assert.match(
        section,
        /created_at\s+timestamptz\s+NOT NULL\s+DEFAULT\s+now\(\)/i,
        `${table} is missing its creation time`
      );
      assert.match(
        section,
        /updated_at\s+timestamptz\s+NOT NULL\s+DEFAULT\s+now\(\)/i,
        `${table} is missing its update time`
      );
    }
    const playsetSection = tableSection(sql, "playset_scenes");
    assert.ok(
      !/\bstatus\b|\boutcome\b/.test(playsetSection),
      "playset_scenes carries world play state"
    );
  });

  it("deletes a chapter's scenes with the chapter on both sides", () => {
    const sql = text();
    assert.match(
      tableSection(sql, "playset_scenes"),
      /FOREIGN KEY\s*\(\s*chapter_id\s*,\s*playset_id\s*\)\s*REFERENCES\s+public\.playset_chapters\s*\(\s*id\s*,\s*playset_id\s*\)\s+ON DELETE CASCADE/i,
      "deleting a playset chapter does not delete its scenes"
    );
    assert.match(
      tableSection(sql, "world_scenes"),
      /FOREIGN KEY\s*\(\s*chapter_id\s*,\s*world_id\s*\)\s*REFERENCES\s+public\.world_chapters\s*\(\s*id\s*,\s*world_id\s*\)\s+ON DELETE CASCADE/i,
      "deleting a world chapter does not delete its scenes"
    );
  });

  it("gives world scenes a fenced status and outcome defaulting to upcoming and none, an outcome note and a status stamp, with nothing fencing one scene in play", () => {
    const sql = text();
    const section = tableSection(sql, "world_scenes");
    assert.match(
      section,
      /status\s+text\s+NOT NULL\s+DEFAULT\s+'upcoming'/i,
      "world_scenes status does not default to upcoming"
    );
    for (const status of ["upcoming", "in_play", "done"]) {
      assert.ok(
        section.includes(`'${status}'`),
        `world_scenes does not allow status ${status}`
      );
    }
    assert.match(
      section,
      /outcome\s+text\s+NOT NULL\s+DEFAULT\s+'none'/i,
      "world_scenes outcome does not default to none"
    );
    for (const outcome of ["none", "win", "lose", "skip"]) {
      assert.ok(
        section.includes(`'${outcome}'`),
        `world_scenes does not allow outcome ${outcome}`
      );
    }
    assert.match(
      section,
      /outcome_note\s+text\s+NOT NULL/i,
      "world_scenes is missing its outcome note"
    );
    assert.match(
      section,
      /status_changed_at\s+timestamptz\s+NOT NULL\s+DEFAULT\s+now\(\)/i,
      "world_scenes does not stamp when its status began"
    );
    assert.match(
      sql,
      /BEFORE UPDATE OF status ON public\.world_scenes[\s\S]*?stamp_world_scene_status/i,
      "a status change does not restamp when the status began"
    );
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.stamp_world_scene_status_change\(\)[\s\S]*?IF NEW\.status IS DISTINCT FROM OLD\.status THEN\s+NEW\.status_changed_at := now\(\);/i,
      "the status stamp does not restamp only when the status actually changes"
    );
    assert.ok(
      !/UNIQUE[^;]*world_scenes/i.test(sql),
      "a uniqueness fence keeps more than one scene from being in play at once"
    );
  });

  it("lets only an adventure's creator read and write its chapters and scenes, and grants nothing to anon", () => {
    const sql = text();
    for (const table of ["playset_chapters", "playset_scenes"]) {
      assert.match(
        sql,
        new RegExp(
          `ALTER TABLE\\s+public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`,
          "i"
        ),
        `${table} has no row-level security`
      );
      assert.match(
        sql,
        new RegExp(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON public\\.${table} TO authenticated`,
          "i"
        ),
        `the creator policies on ${table} have no table grant`
      );
      for (const op of ["select", "insert", "update", "delete"]) {
        const body = policyBody(sql, `${table}_${op}_creator`);
        assert.match(
          body,
          new RegExp(`\\bFOR ${op.toUpperCase()}\\b`, "i"),
          `the ${op} policy on ${table} is not a FOR ${op.toUpperCase()} policy`
        );
        assert.match(
          body,
          /private\.is_playset_creator\(playset_id\)/i,
          `${op} on ${table} does not require the creator`
        );
      }
      const update = policyBody(sql, `${table}_update_creator`);
      assert.equal(
        update.match(/private\.is_playset_creator\(playset_id\)/gi)?.length,
        2,
        `the update policy on ${table} does not require the creator in USING and WITH CHECK`
      );
    }
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });

  it("lets only a world's GMs read and write its chapters and scenes -- no player ever reads one -- and grants nothing to anon", () => {
    const sql = text();
    for (const table of ["world_chapters", "world_scenes"]) {
      assert.match(
        sql,
        new RegExp(
          `ALTER TABLE\\s+public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`,
          "i"
        ),
        `${table} has no row-level security`
      );
      assert.match(
        sql,
        new RegExp(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON public\\.${table} TO authenticated`,
          "i"
        ),
        `${table} is not granted to signed-in callers`
      );
      for (const op of ["select", "insert", "update", "delete"]) {
        const body = policyBody(sql, `${table}_${op}_gm`);
        assert.match(
          body,
          new RegExp(`\\bFOR ${op.toUpperCase()}\\b`, "i"),
          `the ${op} policy on ${table} is not a FOR ${op.toUpperCase()} policy`
        );
        assert.match(
          body,
          /private\.is_world_gm\(world_id\)/i,
          `${op} on ${table} does not require a world GM`
        );
        assert.ok(
          !/is_world_viewer|shared_with_players/.test(body),
          `the ${op} policy on ${table} admits a player`
        );
      }
      const update = policyBody(sql, `${table}_update_gm`);
      assert.equal(
        update.match(/private\.is_world_gm\(world_id\)/gi)?.length,
        2,
        `the update policy on ${table} does not require a world GM in USING and WITH CHECK`
      );
    }
  });

  it("never lets a chapter or scene move to another adventure or world by a direct update", () => {
    const sql = text();
    for (const [table, column, what] of [
      ["playset_chapters", "playset_id", "playset chapter"],
      ["world_chapters", "world_id", "world chapter"],
      ["playset_scenes", "playset_id", "playset scene"],
      ["world_scenes", "world_id", "world scene"],
    ]) {
      assert.match(
        sql,
        new RegExp(
          `BEFORE UPDATE OF ${column} ON public\\.${table}`,
          "i"
        ),
        `a ${what} can move by a direct update`
      );
    }
    assert.ok(
      (sql.match(/RAISE EXCEPTION 'a (?:playset|world) (?:chapter|scene) cannot move[^']*' USING ERRCODE = '23514'/gi) ?? []).length === 4,
      "the immutability guards do not refuse with 23514"
    );
  });

  it("registers the chapter copy at step position 80 with the deterministic chapter id", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.playset_copy_steps \(position, kind, function_name\) VALUES\s*\(\s*80\s*,\s*'chapters'\s*,\s*'copy_playset_chapters'\s*\)/i,
      "the chapter copy is not registered at step position 80"
    );
    const section = functionSection(sql, "private.copy_playset_chapters");
    assert.match(
      section,
      /^\(\s*pid text,\s*new_world_id uuid\s*\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SET search_path = ''/i,
      "copy_playset_chapters does not take (pid text, new_world_id uuid) returning void with an empty search path"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the private chapter copy is a security definer; the start function owns the caller check"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_chapters \([^)]*title[^)]*summary[^)]*sort_order[\s\S]*?private\.playset_copy_id\(new_world_id, 'chapter', src\.id\)[\s\S]*?FROM public\.playset_chapters src\s+WHERE src\.playset_id = pid/i,
      "chapters do not copy with deterministic chapter ids carrying title, summary and order"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.copy_playset_chapters\(text, uuid\) FROM PUBLIC, anon, authenticated/i,
      "the private chapter copy function is not revoked from app roles"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.copy_playset_chapters/i.test(sql),
      "the private chapter copy function is granted to an app role"
    );
  });

  it("registers the scene copy at step position 90 with the deterministic scene id, remapping every link kind in order, dropping stray links, copying the passage as is, and starting upcoming with no outcome", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.playset_copy_steps \(position, kind, function_name\) VALUES\s*\(\s*90\s*,\s*'scenes'\s*,\s*'copy_playset_scenes'\s*\)/i,
      "the scene copy is not registered at step position 90"
    );
    const section = functionSection(sql, "private.copy_playset_scenes");
    assert.match(
      section,
      /^\(\s*pid text,\s*new_world_id uuid\s*\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SET search_path = ''/i,
      "copy_playset_scenes does not take (pid text, new_world_id uuid) returning void with an empty search path"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the private scene copy is a security definer; the start function owns the caller check"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_scenes \([^)]*win_outcome[^)]*lose_outcome[^)]*skip_outcome[^)]*npc_ids[^)]*place_ids[^)]*handout_ids[^)]*threat_ids[^)]*picture_ids[^)]*passage_book[^)]*passage_section[^)]*status[^)]*outcome[^)]*outcome_note[\s\S]*?private\.playset_copy_id\(new_world_id, 'scene', src\.id\)[\s\S]*?private\.playset_copy_id\(new_world_id, 'chapter', src\.chapter_id\)[\s\S]*?'upcoming'[\s\S]*?'none'/i,
      "scenes do not copy with deterministic scene ids, the copied chapter, every link kind and the passage, starting upcoming with no outcome"
    );
    for (const [list, table, kind] of [
      ["npc_ids", "playset_npcs", "npc"],
      ["place_ids", "playset_locations", "location"],
      ["handout_ids", "playset_handouts", "handout"],
      ["threat_ids", "playset_threats", "threat"],
      ["picture_ids", "playset_pictures", "picture"],
    ]) {
      assert.match(
        section,
        new RegExp(
          `private\\.playset_copy_id\\(new_world_id, '${kind}', named\\.id\\)[\\s\\S]*?FROM unnest\\(src\\.${list}\\) WITH ORDINALITY AS wanted\\([\\s\\S]*?JOIN public\\.${table} named\\s+ON named\\.id = wanted\\.[a-z_]+\\s+AND named\\.playset_id = pid`,
          "i"
        ),
        `${list} are not remapped to their copies in order, dropping ids that name nothing in the adventure`
      );
    }
    assert.match(
      section,
      /src\.passage_book,\s*src\.passage_section/i,
      "the passage is not copied as is"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.copy_playset_scenes\(text, uuid\) FROM PUBLIC, anon, authenticated/i,
      "the private scene copy function is not revoked from app roles"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.copy_playset_scenes/i.test(sql),
      "the private scene copy function is granted to an app role"
    );
  });

  it("registers both world tables in the broadcast registry as GMs only, with gm_only triggers", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.world_broadcast_registry \(table_name, family, rule\) VALUES\s*\(\s*'world_chapters'\s*,\s*'chapters'\s*,\s*'gm_only'\s*\)/i,
      "world_chapters is not registered as GMs only"
    );
    assert.match(
      sql,
      /INSERT INTO private\.world_broadcast_registry \(table_name, family, rule\) VALUES\s*\(\s*'world_scenes'\s*,\s*'scenes'\s*,\s*'gm_only'\s*\)/i,
      "world_scenes is not registered as GMs only"
    );
    assert.match(
      sql,
      /CREATE TRIGGER realtime_broadcast_world_chapters\s+AFTER INSERT OR UPDATE OR DELETE ON public\.world_chapters\s+FOR EACH ROW EXECUTE FUNCTION private\.broadcast_world_change\('chapters', 'gm_only'\)/i,
      "world_chapters has no gm_only broadcast trigger"
    );
    assert.match(
      sql,
      /CREATE TRIGGER realtime_broadcast_world_scenes\s+AFTER INSERT OR UPDATE OR DELETE ON public\.world_scenes\s+FOR EACH ROW EXECUTE FUNCTION private\.broadcast_world_change\('scenes', 'gm_only'\)/i,
      "world_scenes has no gm_only broadcast trigger"
    );
  });
});
