import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Picture library records (#813, spec #708): playset_pictures holds an
// adventure's pictures (creator-only, files named inside the adventure's
// own playsets/ folder, one row per digest) and world_pictures holds the
// copies a campaign starts with (no client insert/update rule at all --
// only owner-run functions write them -- while GMs may delete and read
// every row and campaign members only revealed ones). Both carry a
// generated full-text column over the file name, caption and tags for
// prefix search through the data API. The copy runs as step 10 of the
// start function's step list (#799) with the deterministic copy id
// (kind 'picture'), and world_pictures broadcasts through the registry
// (#800): revealed rows to players, every row to GMs.
const picturesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_picture_records.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_picture_records.sql migration (#813)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, picturesFile()), "utf8");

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

const KINDS = ["map", "portrait", "handout", "lore", "scene", "other"];

describe("picture records migration (#813)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after the copy-steps and registry migrations", () => {
    assert.equal(picturesFile(), "20270301060000_picture_records.sql");
    const stamp = picturesFile().slice(0, 14);
    assert.ok(stamp > "20270301010000", `${picturesFile()} would run before the step list / broadcast registry it extends`);
  });

  it("creates both picture tables with the library's columns, the hidden flag defaulting to false", () => {
    const sql = text();
    for (const [table, parent] of [
      ["playset_pictures", "playset_id"],
      ["world_pictures", "world_id"],
    ]) {
      const section = tableSection(sql, table);
      for (const column of [
        "storage_name text NOT NULL",
        "preview_name text NULL",
        "digest text NOT NULL",
        "original_file_name text NOT NULL",
        "package_path text",
        "mime_type text NOT NULL",
        "size_bytes bigint NOT NULL",
        "width integer NULL",
        "height integer NULL",
        "caption text NOT NULL",
        "tags text[] NOT NULL",
        `shared_with_players boolean NOT NULL DEFAULT false`,
        "kind text NOT NULL",
        "created_at timestamptz NOT NULL DEFAULT now()",
      ]) {
        assert.ok(
          section.includes(column),
          `${table} is missing column shape: ${column}`
        );
      }
      assert.match(
        section,
        new RegExp(`${parent}\\s`),
        `${table} does not carry its parent link ${parent}`
      );
      assert.match(
        section,
        /char_length\(caption\)\s*<=\s*2000/i,
        `${table} does not bound the caption at 2,000 characters`
      );
      for (const kind of KINDS) {
        assert.ok(
          section.includes(`'${kind}'`),
          `${table} does not allow picture kind ${kind}`
        );
      }
      assert.match(
        section,
        /digest\s*~\s*'\^\[0-9a-f\]\{64\}\$'/i,
        `${table} does not require a SHA-256 hex digest`
      );
    }
    assert.match(
      tableSection(sql, "playset_pictures"),
      /REFERENCES public\.playsets \(id\) ON DELETE CASCADE/i,
      "playset pictures do not hang off their playset"
    );
    assert.match(
      tableSection(sql, "world_pictures"),
      /REFERENCES public\.worlds \(id\) ON DELETE CASCADE/i,
      "world pictures do not hang off their world"
    );
  });

  it("declares the tag-joining helper immutable, pure and ungranted, as a generated column requires", () => {
    const sql = text();
    const section = functionSection(sql, "private.picture_tags_to_text");
    assert.match(
      section,
      /^\(\s*picture_tags text\[\]\s*\)\s*RETURNS text\s*LANGUAGE plpgsql\s*IMMUTABLE\s*SET search_path = ''/i,
      "picture_tags_to_text is not an immutable plpgsql helper with a pinned search path"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.picture_tags_to_text/i.test(sql),
      "the tag helper is granted to an app role"
    );
    // It sorts before the tables whose generated columns call it.
    assert.ok(
      sql.indexOf("CREATE FUNCTION private.picture_tags_to_text") <
        sql.indexOf("CREATE TABLE IF NOT EXISTS public.playset_pictures"),
      "the tag helper is defined after the tables that call it"
    );
  });

  it("holds one adventure's digest once", () => {
    assert.match(
      text(),
      /UNIQUE\s*\(\s*playset_id\s*,\s*digest\s*\)/i,
      "an adventure may hold the same digest twice"
    );
  });

  it("keeps an adventure record's storage and preview names inside its own folder", () => {
    const section = tableSection(text(), "playset_pictures");
    assert.match(
      section,
      /starts_with\(storage_name,\s*'playsets\/' \|\| playset_id \|\| '\/'\)/i,
      "the storage name is not kept inside playsets/<adventure id>/"
    );
    assert.match(
      section,
      /starts_with\(preview_name,\s*'playsets\/' \|\| playset_id \|\| '\/'\)/i,
      "the preview name is not kept inside playsets/<adventure id>/"
    );
  });

  it("carries a generated full-text column over file name, caption and tags, indexed, on both tables", () => {
    const sql = text();
    for (const table of ["playset_pictures", "world_pictures"]) {
      const section = tableSection(sql, table);
      assert.match(
        section,
        /search_vector tsvector GENERATED ALWAYS AS \(\s*to_tsvector\('english',\s*coalesce\(original_file_name/i,
        `${table} full text does not start from the file name`
      );
      assert.ok(
        section.includes("caption") && section.includes("tags"),
        `${table} full text does not cover caption and tags`
      );
      // Tags reach the column through the immutable join helper:
      // array_to_string is STABLE, so a generated column over it is
      // rejected ("generation expression is not immutable").
      assert.ok(
        section.includes("private.picture_tags_to_text(tags)"),
        `${table} full text does not join its tags through the helper`
      );
      assert.ok(
        !section.includes("array_to_string"),
        `${table} full text uses the STABLE array_to_string`
      );
      assert.match(
        sql,
        new RegExp(
          `CREATE INDEX IF NOT EXISTS ${table}_search\\s+ON public\\.${table} USING gin \\(search_vector\\)`,
          "i"
        ),
        `${table} full text is not indexed`
      );
    }
  });

  it("lets only an adventure's creator read and write its records", () => {
    const sql = text();
    for (const [operation, clauses] of [
      ["SELECT", "USING"],
      ["INSERT", "WITH CHECK"],
      ["UPDATE", "USING"],
      ["DELETE", "USING"],
    ]) {
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "playset_pictures_${operation.toLowerCase()}_creator" ON public\\.playset_pictures\\s+FOR ${operation} TO authenticated[\\s\\S]*?private\\.is_playset_creator\\(playset_id\\)`,
          "i"
        ),
        `no creator-only ${operation} policy on playset_pictures`
      );
      void clauses;
    }
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playset_pictures TO authenticated/i,
      "the creator policies have no table grant"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });

  it("gives world records no client insert or update rule, GM delete and reveal-aware reads only", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY "world_pictures_insert/i.test(sql),
      "world_pictures has a client insert policy"
    );
    assert.ok(
      !/CREATE POLICY "world_pictures_update/i.test(sql),
      "world_pictures has a client update policy"
    );
    assert.match(
      sql,
      /CREATE POLICY "world_pictures_select_gm_or_revealed" ON public\.world_pictures\s+FOR SELECT TO authenticated USING \(\s*private\.is_world_gm\(world_id\)\s+OR \(shared_with_players AND private\.is_world_viewer\(world_id\)\)\s*\)/i,
      "world reads are not GM-every-row / member-revealed-only"
    );
    assert.match(
      sql,
      /CREATE POLICY "world_pictures_delete_gm" ON public\.world_pictures\s+FOR DELETE TO authenticated USING \(\s*private\.is_world_gm\(world_id\)\s*\)/i,
      "world GMs may not delete world records directly"
    );
    assert.match(
      sql,
      /GRANT SELECT, DELETE ON public\.world_pictures TO authenticated/i,
      "the world table grants more than select and delete to the client"
    );
    assert.ok(
      !/GRANT[^;]*INSERT[^;]*ON public\.world_pictures/i.test(sql) &&
        !/GRANT[^;]*UPDATE[^;]*ON public\.world_pictures/i.test(sql),
      "the client is granted world inserts or updates"
    );
  });

  it("registers the copy at step position 10 with the deterministic picture id, keeping name, caption, tags, kind and hidden flag", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.playset_copy_steps \(position, kind, function_name\) VALUES\s*\(\s*10\s*,\s*'pictures'\s*,\s*'copy_playset_pictures'\s*\)/i,
      "the picture copy is not registered at step position 10"
    );
    const section = functionSection(sql, "private.copy_playset_pictures");
    assert.match(
      section,
      /^\(\s*pid text,\s*new_world_id uuid\s*\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SET search_path = ''/i,
      "copy_playset_pictures does not take (pid text, new_world_id uuid) returning void with an empty search path"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_pictures \([^)]*storage_name[^)]*preview_name[^)]*caption[^)]*tags[^)]*kind[^)]*shared_with_players[\s\S]*?private\.playset_copy_id\(new_world_id, 'picture', src\.id\)[\s\S]*?src\.storage_name,\s*src\.preview_name[\s\S]*?src\.caption,\s*src\.tags,\s*src\.kind,\s*src\.shared_with_players[\s\S]*?FROM public\.playset_pictures src\s+WHERE src\.playset_id = pid/i,
      "the copy does not keep storage name, caption, tags, kind and hidden flag under the deterministic picture id"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.copy_playset_pictures\(text, uuid\) FROM PUBLIC, anon, authenticated/i,
      "the private copy function is not revoked from app roles"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.copy_playset_pictures/i.test(sql),
      "the private copy function is granted to an app role"
    );
  });

  it("registers world_pictures in the broadcast registry with a players-see-revealed trigger", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.world_broadcast_registry \(table_name, family, rule\) VALUES\s*\(\s*'world_pictures'\s*,\s*'pictures'\s*,\s*'players_see_revealed'\s*\)/i,
      "world_pictures is not registered in the broadcast registry"
    );
    assert.match(
      sql,
      /CREATE TRIGGER realtime_broadcast_world_pictures\s+AFTER INSERT OR UPDATE OR DELETE ON public\.world_pictures\s+FOR EACH ROW EXECUTE FUNCTION private\.broadcast_world_change\('pictures', 'players_see_revealed'\)/i,
      "world_pictures has no players-see-revealed broadcast trigger"
    );
  });

  it("never lets a picture record move to another adventure or world by a direct update", () => {
    const sql = text();
    assert.match(
      sql,
      /BEFORE UPDATE OF playset_id ON public\.playset_pictures/i,
      "a playset picture can move playsets"
    );
    assert.match(
      sql,
      /BEFORE UPDATE OF world_id ON public\.world_pictures/i,
      "a world picture can move worlds"
    );
    assert.ok(
      (sql.match(/RAISE EXCEPTION 'a (?:playset|world) picture cannot move to another (?:playset|world)' USING ERRCODE = '23514'/gi) ?? []).length === 2,
      "both immutability guards do not refuse with 23514"
    );
  });
});
