import type {
  PostgresChangePayload,
  RowChange,
} from "api-calls/realtime/listenToRows";
import { worldDescriptionSeedBytes } from "api-calls/notes/noteContent";
import { definedColumns } from "api-calls/definedColumns";
import { World } from "api-calls/world/_world.type";

/**
 * Identifiers and row mapping for the worlds table. The data layer is the
 * only place that names backend tables, live-update channels and guide
 * RPCs; stores, pages and components stay backend-free.
 *
 * Access follows decision #12: a world's owners and the GMs of every
 * campaign linked to it manage the world; members of linked campaigns read
 * it. The database enforces this, so listeners fetch without client-side
 * ownership filters: rows a person may not see never arrive.
 */

export const WORLDS_TABLE = "worlds";

export interface WorldRow {
  id: string;
  setting_key: string;
  name: string;
  description: string | null;
  introduction: string | null;
  new_truths: Record<string, unknown>;
  show_truths: boolean;
  owner_ids: string[];
  created_at: string;
  updated_at: string;
}

export function constructUserWorldsChannelName(uid: string): string {
  return `user-worlds:${uid}`;
}

export function constructWorldChannelName(worldId: string): string {
  return `world:${worldId}`;
}

export function constructWorldIdFilter(worldId: string): string {
  return `id=eq.${worldId}`;
}

/**
 * Turns a world row into the document shape stores and pages read. The
 * description travels as base64 beside the row; the note server owns the
 * live bytes (see the world-descriptions scope), so this is the initial
 * value for a fresh document. The saved copy is decoded through the
 * notes' seed helper (tickets #469, #474), the one place that decodes
 * the description column — imported from its leaf home so this mapping
 * does not import the Note document module, which imports this
 * mapping's table name back.
 */
export function worldRowToDocument(row: WorldRow): World {
  const doc: World = {
    settingKey: row.setting_key,
    name: row.name,
    // A row read without the column (before the switch existed)
    // keeps showing truths, the default every world starts with
    // (#812).
    showTruths: row.show_truths ?? true,
    ownerIds: row.owner_ids ?? [],
  };
  if (row.introduction) {
    doc.introduction = row.introduction;
  }
  const seed = worldDescriptionSeedBytes(row.description);
  if (seed) {
    doc.worldDescription = seed;
  }
  if (row.new_truths && Object.keys(row.new_truths).length > 0) {
    doc.newTruths = row.new_truths as World["newTruths"];
  }
  return doc;
}

const documentFieldToColumn: Record<string, string> = {
  settingKey: "setting_key",
  name: "name",
  introduction: "introduction",
  newTruths: "new_truths",
  showTruths: "show_truths",
};

/**
 * Converts an app-level world update into row columns. The description is
 * absent here: it is a Yjs document on the note server, read through the
 * Note document module (exports bulk-read it; the sheet seeds from the
 * row-mapped bytes above), with no direct write path (ticket #429).
 * owner_ids is intentionally absent -- ownership changes go only through
 * the owners-only add/remove_world_guide RPCs, so a direct row update can
 * never carry it (the database rejects owner_ids changes from non-owners
 * too).
 */
export function worldUpdateToColumns(
  update: Partial<World>
): Record<string, unknown> {
  return definedColumns(
    update as Record<string, unknown>,
    documentFieldToColumn
  );
}

export function worldPayloadToChange(
  payload: PostgresChangePayload<WorldRow>
): RowChange<WorldRow> | null {
  if (payload.eventType === "DELETE") {
    const old = payload.old as Partial<WorldRow>;
    return typeof old.id === "string"
      ? { kind: "remove", key: old.id }
      : null;
  }
  const row = payload.new as Partial<WorldRow>;
  return row && typeof row.id === "string"
    ? { kind: "upsert", row: row as WorldRow }
    : null;
}
