import { Datasworn } from "@datasworn-community/core";

interface OracleTableBaseDraft {
  name: string;
  description?: string;
  replacesId?: string;
  showDetails?: boolean;
  /** The die the table rolls on, like "1d100"; absent means 1d100. */
  dice?: string;
  /**
   * The collection a new table joins, picked when adding where the host
   * offers collections (#738); an edit never moves a table between them.
   */
  oracleCollectionId?: string;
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
  /**
   * Oracle collections a new table may join (#738), offered only when
   * adding; absent or empty shows no collection picker.
   */
  collections?: { id: string; label: string }[];
  /**
   * Whether the form shows the dice field (#738): a ruleset draft carries
   * its table's die, where the homebrew editor's stored tables roll on
   * the form's longstanding d100 and never showed one.
   */
  dice?: boolean;
}
