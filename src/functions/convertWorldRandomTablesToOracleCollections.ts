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
 * list groups the tables under the world. Each table's roll ranges
 * become cumulative chances in low-to-high order, which reproduces
 * the same ranges and the table's die size (a d100 when none is set)
 * for a table whose ranges cover its die, as every written table is
 * checked to do (#483). A world with no tables gets no collection.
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

  return convertStoredOraclesToCollections(
    worldId,
    { [WORLD_RANDOM_TABLES_COLLECTION_ID]: storedCollection },
    storedTables,
  );
}
