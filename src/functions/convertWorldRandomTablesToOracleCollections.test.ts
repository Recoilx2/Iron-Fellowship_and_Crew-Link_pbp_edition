import { describe, expect, it } from "vitest";
import type { WorldRandomTableRow } from "api-calls/world/worldRandomTables";
import { convertWorldRandomTablesToOracleCollections } from "./convertWorldRandomTablesToOracleCollections";

function table(
  overrides: Partial<WorldRandomTableRow>,
): WorldRandomTableRow {
  return {
    id: "table-1",
    world_id: "world-1",
    name: "Weather",
    shared_with_players: true,
    die_size: 6,
    rows: [
      { low: 1, high: 3, result: "Calm" },
      { low: 4, high: 6, result: "Storm" },
    ],
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("convertWorldRandomTablesToOracleCollections (#369)", () => {
  it("converts a world table to a rollable oracle with the same ranges and die, grouped under the world's name", () => {
    const collections = convertWorldRandomTablesToOracleCollections(
      "world-1",
      "Ember Coast",
      // Rows stored out of order: the ranges must still come through.
      [
        table({
          rows: [
            { low: 4, high: 6, result: "Storm" },
            { low: 1, high: 3, result: "Calm" },
          ],
        }),
      ],
    );

    const roots = Object.values(collections);
    expect(roots).toHaveLength(1);
    expect(roots[0].name).toBe("Ember Coast");

    const oracle = Object.values(roots[0].contents ?? {})[0];
    expect(oracle.name).toBe("Weather");
    expect(oracle.dice).toBe("1d6");
    expect(oracle.oracle_type).toBe("table_text");
    const rows = (
      oracle as unknown as {
        rows: { roll: { min: number; max: number }; text: string }[];
      }
    ).rows;
    expect(rows.map((row) => [row.roll.min, row.roll.max, row.text])).toEqual([
      [1, 3, "Calm"],
      [4, 6, "Storm"],
    ]);
  });

  it("rolls a table with no die size set as a d100", () => {
    const collections = convertWorldRandomTablesToOracleCollections(
      "world-1",
      "Ember Coast",
      [
        table({
          die_size: null,
          rows: [
            { low: 1, high: 90, result: "Fair" },
            { low: 91, high: 100, result: "Wondrous" },
          ],
        }),
      ],
    );

    const oracle = Object.values(
      Object.values(collections)[0].contents ?? {},
    )[0] as unknown as {
      dice: string;
      rows: { roll: { min: number; max: number }; text: string }[];
    };
    expect(oracle.dice).toBe("1d100");
    expect(oracle.rows.map((row) => [row.roll.min, row.roll.max])).toEqual([
      [1, 90],
      [91, 100],
    ]);
  });

  it("keeps a valid table's die size: ranges covering die_size roll that die", () => {
    // Written tables are checked to cover 1..die_size exactly (#483),
    // so the converted oracle's die is the table's die_size and its
    // ranges sum to it. If that drifted, these assertions fail.
    const collections = convertWorldRandomTablesToOracleCollections(
      "world-1",
      "Ember Coast",
      [
        table({
          die_size: 20,
          rows: [
            { low: 1, high: 17, result: "Path" },
            { low: 18, high: 20, result: "Peril" },
          ],
        }),
      ],
    );

    const oracle = Object.values(
      Object.values(collections)[0].contents ?? {},
    )[0] as unknown as {
      dice: string;
      rows: { roll: { min: number; max: number }; text: string }[];
    };
    expect(oracle.dice).toBe("1d20");
    expect(oracle.rows.map((row) => [row.roll.min, row.roll.max, row.text])).toEqual([
      [1, 17, "Path"],
      [18, 20, "Peril"],
    ]);
  });

  it("returns no collection for a world without tables", () => {
    expect(
      convertWorldRandomTablesToOracleCollections("world-1", "Ember Coast", []),
    ).toEqual({});
  });
});
