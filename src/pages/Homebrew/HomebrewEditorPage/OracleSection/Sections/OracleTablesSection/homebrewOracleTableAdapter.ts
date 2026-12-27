import { Datasworn } from "@datasworn-community/core";
import { DocumentUpdate } from "api-calls/helpers.type";
import { HomebrewOracleTableDocument } from "api-calls/homebrew/oracles/tables/_homebrewOracleTable.type";
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "./OracleTableFormTypes";

/** The slice of the rules store the choices are built from. */
export interface HomebrewOracleTableChoicesSource {
  oracleMaps: {
    nonReplacedOracleTableRollableMap: Record<
      string,
      Datasworn.OracleRollableTable
    >;
  };
}

/** Turn a stored homebrew table into the draft the form edits. */
export function homebrewOracleTableToDraft(
  table: HomebrewOracleTableDocument
): OracleTableFormDraft {
  if (!table.columnLabels.detail) {
    return {
      name: table.label,
      description: table.description,
      replacesId: table.replaces ?? undefined,
      showDetails: false,
      columnValues: table.rows.map((row) => ({
        result: row.result,
        rollChance: row.chance,
      })),
    };
  }
  return {
    name: table.label,
    description: table.description,
    replacesId: table.replaces ?? undefined,
    showDetails: true,
    columnValues: table.rows.map((row) => ({
      result: row.result,
      rollChance: row.chance,
      detail: row.detail,
    })),
  };
}

/** Turn a saved draft back into the stored record, exactly as today's form saves it. */
export function draftToHomebrewOracleTable(
  draft: OracleTableFormDraft,
  homebrewId: string,
  parentCollectionId: string
): HomebrewOracleTableDocument {
  const oracleTable: HomebrewOracleTableDocument = {
    collectionId: homebrewId,
    oracleCollectionId: parentCollectionId,
    label: draft.name,
    columnLabels: {
      roll: "Roll",
      result: "Result",
    },
    rows: draft.columnValues.map((row) => {
      const newRow: { result: string; chance: number; detail?: string } = {
        result: row.result,
        chance: row.rollChance,
      };
      const detail = (row as { detail?: string }).detail;
      if (draft.showDetails && detail) {
        newRow.detail = detail;
      }
      return newRow;
    }),
  };
  if (draft.description) {
    oracleTable.description = draft.description;
  }
  if (draft.showDetails) {
    oracleTable.columnLabels.detail = "Details";
  }
  oracleTable.replaces = draft.replacesId ?? null;
  return oracleTable;
}

/** Build the choices the form offers from the loaded rules. */
export function buildHomebrewOracleTableChoices(
  rules: HomebrewOracleTableChoicesSource
): OracleTableFormChoices {
  return {
    tables: rules.oracleMaps.nonReplacedOracleTableRollableMap,
  };
}

export interface HomebrewOracleTableSaveOptions {
  createTable: (table: HomebrewOracleTableDocument) => Promise<void>;
  updateTable: (
    tableId: string,
    table: DocumentUpdate<HomebrewOracleTableDocument>
  ) => Promise<void>;
  homebrewId: string;
  parentCollectionId: string;
  existingTableId?: string;
}

/**
 * The save callback the form calls. Resolves when the table is stored, rejects
 * with the refusal the form shows. Creates or updates exactly as today's form does.
 */
export function makeHomebrewOracleTableSaveCallback(
  options: HomebrewOracleTableSaveOptions
): (draft: OracleTableFormDraft) => Promise<void> {
  return async (draft) => {
    const table = draftToHomebrewOracleTable(
      draft,
      options.homebrewId,
      options.parentCollectionId
    );
    if (options.existingTableId) {
      await options.updateTable(options.existingTableId, table);
    } else {
      await options.createTable(table);
    }
  };
}
