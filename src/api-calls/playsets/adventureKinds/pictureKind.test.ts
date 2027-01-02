import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  PLAYSET_PICTURE_COLUMNS,
  pictureKindDefinition,
  readPlaysetPictureRow,
  type PlaysetPictureTableRow,
} from "./pictureKind";

// Seam under test: the picture kind's definition (#822) against the
// tables the picture records migration (#813) really creates. Every
// column the definition selects, and every field its row reader
// requires, must be a column of the table -- a list naming a column
// the table does not have makes every read through the definition
// fail, which is what #1371 shipped.

const migration = readFileSync(
  new URL(
    "../../../../supabase/migrations/20270301060000_picture_records.sql",
    import.meta.url
  ),
  "utf8"
);

/** The columns one picture table's CREATE TABLE declares, in order; the generated search column is not one a read selects. */
function tableColumns(table: string): string[] {
  const marker = `CREATE TABLE IF NOT EXISTS public.${table}`;
  const start = migration.indexOf(marker);
  if (start < 0) {
    throw new Error(`the picture records migration does not create ${table}`);
  }
  const rest = migration.slice(start + marker.length);
  const next = rest.search(/CREATE TABLE IF NOT EXISTS /);
  const section = next >= 0 ? rest.slice(0, next) : rest;
  return section
    .split("\n")
    .map((line) => /^ {2}([a-z_]+) [a-z]/.exec(line)?.[1])
    .filter(
      (column): column is string =>
        column !== undefined && column !== "search_vector"
    );
}

/** One row shaped like a real playset_pictures row, keyed by the table's own columns. */
function playsetPictureRow(): PlaysetPictureTableRow {
  const values: Record<string, unknown> = {
    id: "picture-1",
    playset_id: "playset-1",
    storage_name: "playsets/playset-1/9f2c4a1d.jpg",
    preview_name: "playsets/playset-1/9f2c4a1d-preview.jpg",
    digest:
      "9f2c4a1d9e7b6c5a4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c",
    original_file_name: "saltmere-harbour.jpg",
    package_path: "pictures/saltmere-harbour.jpg",
    mime_type: "image/jpeg",
    size_bytes: 184320,
    width: 1600,
    height: 900,
    caption: "The harbour at dusk",
    tags: ["harbour", "dusk"],
    kind: "map",
    shared_with_players: true,
    created_at: "2027-01-03T00:00:00.000Z",
  };
  return values as unknown as PlaysetPictureTableRow;
}

describe("the picture kind's definition (#822) against its tables (#1371)", () => {
  it("selects exactly the columns playset_pictures declares", () => {
    const selected = PLAYSET_PICTURE_COLUMNS.split(",").map((column) =>
      column.trim()
    );
    expect([...selected].sort()).toEqual(tableColumns("playset_pictures").sort());
  });

  it("selects exactly the columns world_pictures declares", () => {
    const selected = pictureKindDefinition.worldColumns
      .split(",")
      .map((column) => column.trim());
    expect([...selected].sort()).toEqual(tableColumns("world_pictures").sort());
  });

  it("reads a row holding only the columns playset_pictures declares", () => {
    const row = playsetPictureRow();
    expect(readPlaysetPictureRow(row)).toEqual(row);
  });

  it("refuses a row missing a column it needs", () => {
    const { digest, ...withoutDigest } = playsetPictureRow();
    void digest;
    expect(readPlaysetPictureRow(withoutDigest)).toBeUndefined();
  });
});
