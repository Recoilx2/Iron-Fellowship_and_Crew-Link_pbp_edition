import { Datasworn } from "@datasworn-community/core";
import type { WorldRandomTableRow } from "api-calls/world/worldRandomTables";
import { HomebrewOracleCollectionDocument } from "api-calls/homebrew/oracles/collections/_homebrewOracleCollection.type";
import { HomebrewOracleTableDocument } from "api-calls/homebrew/oracles/tables/_homebrewOracleTable.type";
import { convertStoredOraclesToCollections } from "./convertStoredOraclesToCollections";

/** The one stored collection every table of a world sits under. */
export const WORLD_RANDOM_TABLES_COLLECTION_ID = "world-random-tables";

/**
 * Turns a world's random tables (#390 rows) into the stored-oracle
 * shape and through the same conversion homebrew oracle tables use
 * (#369), so a world table rolls, posts to chat and logs like any
 * oracle. The world's name is the collection's label, so the oracles
 * list groups the tables under the world. A world with no tables gets
 * no collection.
 *
 * The shared conversion rebuilds each table's ranges cumulatively from
 * 1 and sums its die from the row chances -- right for homebrew
 * tables, whose rows are chances, but wrong for a world table, whose
 * rows are stored ranges on a stored die (#685): a table whose ranges
 * leave a gap would roll a smaller die and shift every row after the
 * gap onto the wrong faces. So after the shared conversion each
 * table's stored die (a d100 when none is set) and stored ranges are
 * put back, and a roll that lands in a gap matches no row rather than
 * another row's result.
 *
 * Each entry also remembers whether its table is GM-only (not shared
 * with players), flagged `gms_only` here and read once in
 * `resolveOracleRoll`, so every roll on the table posts GM-only
 * whatever the roller's share switch says (#806).
 */
export function convertWorldRandomTablesToOracleCollections(
  worldId: string,
  worldName: string,
  tables: WorldRandomTableRow[],
): Record<string, Datasworn.OracleTablesCollection> {
  if (tables.length === 0) {
    return {};
  }

  const storedCollection: HomebrewOracleCollectionDocument = {
    collectionId: worldId,
    label: worldName,
  };

  const storedTables: Record<string, HomebrewOracleTableDocument> = {};
  tables.forEach((table) => {
    storedTables[table.id] = {
      collectionId: worldId,
      oracleCollectionId: WORLD_RANDOM_TABLES_COLLECTION_ID,
      label: table.name,
      columnLabels: { roll: "Roll", result: "Result" },
      rows: [...table.rows]
        .sort((a, b) => a.low - b.low || a.high - b.high)
        .map((row) => ({
          result: row.result,
          chance: row.high - row.low + 1,
        })),
    };
  });

  const collections = convertStoredOraclesToCollections(
    worldId,
    { [WORLD_RANDOM_TABLES_COLLECTION_ID]: storedCollection },
    storedTables,
  );

  // Restore each table's stored die and ranges over the rebuilt ones
  // (see the doc comment): the converted rows sit in the same sorted
  // order the stored rows were mapped in.
  for (const table of tables) {
    const oracle = collections[WORLD_RANDOM_TABLES_COLLECTION_ID]?.contents?.[
      table.id
    ] as Datasworn.OracleRollable | undefined;
    if (!oracle) {
      continue;
    }
    const sortedRows = [...table.rows].sort(
      (a, b) => a.low - b.low || a.high - b.high,
    );
    oracle.dice = `1d${table.die_size ?? 100}`;
    oracle.rows = oracle.rows.map((row, index) => ({
      ...row,
      roll: { min: sortedRows[index].low, max: sortedRows[index].high },
    }));
    (oracle as Datasworn.OracleRollable & { gms_only?: boolean }).gms_only =
      !table.shared_with_players;
  }

  return collections;
}
