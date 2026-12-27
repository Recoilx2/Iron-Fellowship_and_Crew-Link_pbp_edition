import { Datasworn } from "@datasworn-community/core";

interface OracleTableBaseDraft {
  name: string;
  description?: string;
  replacesId?: string;
  showDetails?: boolean;
}

export interface OracleTableSimpleDraft extends OracleTableBaseDraft {
  showDetails: false;
  columnValues: { rollChance: number; result: string }[];
}

export interface OracleTableDetailsDraft extends OracleTableBaseDraft {
  showDetails: true;
  columnValues: { rollChance: number; result: string; detail?: string }[];
}

/**
 * The fields the oracle table form shows, independent of where the table is
 * stored. `undefined` as the draft means "add a new table".
 */
export type OracleTableFormDraft = OracleTableSimpleDraft | OracleTableDetailsDraft;

/**
 * The choices the form offers, independent of where they come from.
 * An empty list where the host has none.
 */
export interface OracleTableFormChoices {
  /** Tables the "replaces" picker offers, keyed by table id. */
  tables: Record<string, Datasworn.OracleRollableTable>;
}
