/**
 * Identifiers for the playsets table, plus the table's row shape and
 * its row parsing: this module owns the table name, what a row looks
 * like and how a raw row is read. The data layer is the only place that
 * names the backend table; stores, pages and components stay
 * backend-free.
 */

export const PLAYSETS_TABLE = "playsets";

/** One row of the playsets table (#389). */
export interface PlaysetTableRow {
  id: string;
  name: string;
  creator: string | null;
  description: string;
  introduction: string;
  created_at: string;
  updated_at: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads one playsets-table row, or undefined when it is not shaped like one. */
export function readPlaysetRow(value: unknown): PlaysetTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, name, creator, description, introduction, created_at, updated_at } =
    value;
  if (typeof id !== "string" || typeof name !== "string") {
    return undefined;
  }
  if (creator !== null && typeof creator !== "string") {
    return undefined;
  }
  if (typeof description !== "string" || typeof introduction !== "string") {
    return undefined;
  }
  if (typeof created_at !== "string" || typeof updated_at !== "string") {
    return undefined;
  }
  return {
    id,
    name,
    creator: creator as string | null,
    description,
    introduction,
    created_at,
    updated_at,
  };
}
