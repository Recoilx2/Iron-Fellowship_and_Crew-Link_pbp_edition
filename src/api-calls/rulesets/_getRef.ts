/**
 * Identifiers for the rulesets catalogue table, plus the table's row shape
 * and its row parsing: this module owns the table name, what a row looks
 * like and how a raw row is read. The data layer is the only place that
 * names the backend table; stores, pages and components stay backend-free.
 */

export const RULESETS_TABLE = "rulesets";

/**
 * The recorded-change history the apply function writes (#320, read
 * for undo in #322): one row per applied builder change.
 */
export const RULESET_CHANGES_TABLE = "ruleset_changes";

/** A `public.rulesets` row's `source`, as stored in the database (#272). */
export type RulesetRowSource = "builtin" | "mounted" | "user";

/** One row of the rulesets table, before the catalogue maps its source. */
export interface RulesetTableRow {
  id: string;
  name: string;
  creator: string | null;
  source: RulesetRowSource;
  /** The row's Datasworn content; null for built-in and mounted rows. */
  content: unknown;
  /** The row's settings values; anything but a record reads as none. */
  settings: unknown;
  copied_from: string | null;
  /**
   * The row's `updated_at`, as stored (the exact timestamp string,
   * unparsed): the apply function's stale check compares against it
   * (#320, #321). Only the single-row reads select it, so listing
   * rows carry none.
   */
  updated_at?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const ROW_SOURCES: RulesetRowSource[] = ["builtin", "mounted", "user"];

/** Reads one rulesets-table row, or undefined when it is not shaped like one. */
export function readRulesetRow(value: unknown): RulesetTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, name, creator, source, content, settings, copied_from, updated_at } =
    value;
  if (typeof id !== "string" || typeof name !== "string") {
    return undefined;
  }
  if (!ROW_SOURCES.includes(source as RulesetRowSource)) {
    return undefined;
  }
  if (creator !== null && typeof creator !== "string") {
    return undefined;
  }
  if (copied_from !== null && typeof copied_from !== "string") {
    return undefined;
  }
  if (updated_at !== undefined && typeof updated_at !== "string") {
    return undefined;
  }
  return {
    id,
    name,
    creator: creator as string | null,
    source: source as RulesetRowSource,
    content,
    settings,
    copied_from: copied_from as string | null,
    updated_at: updated_at as string | undefined,
  };
}
