import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSET_NPCS_TABLE,
  PLAYSET_NPC_COLUMNS,
  playsetNPCInputToColumns,
  readPlaysetNPCRow,
  type PlaysetNPCInput,
  type PlaysetNPCTableRow,
} from "./_getRef";

/**
 * Updates one playset NPC (#364) and returns the row as it now stands.
 * Only the fields given are sent; a name is trimmed and must not be
 * blank. Row-level security allows the update only on the caller's own
 * playsets, so anyone else's row comes back as a failed read, and the
 * database refuses a last location from another playset. Any failure
 * throws and takes the usual generic message.
 */
export const updatePlaysetNPC = createApiFunction<
  { npcId: string } & PlaysetNPCInput,
  PlaysetNPCTableRow
>(async (params) => {
  const { npcId, ...input } = params;
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      throw new Error("A playset NPC needs a name.");
    }
    input.name = name;
  }
  const columns = playsetNPCInputToColumns(input);
  if (Object.keys(columns).length === 0) {
    throw new Error("Nothing to update on the playset NPC.");
  }
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_NPCS_TABLE)
    .update(columns)
    .eq("id", npcId)
    .select(PLAYSET_NPC_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetNPCRow(data);
  if (!row) {
    throw new Error("Failed to update playset NPC.");
  }
  return row;
}, "Failed to update playset NPC.");
