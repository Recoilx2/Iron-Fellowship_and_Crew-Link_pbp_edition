import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSET_NPC_GM_DETAILS_COLUMNS,
  PLAYSET_NPC_GM_DETAILS_TABLE,
  playsetNPCGMDetailsInputToColumns,
  readPlaysetNPCGMDetailsRow,
  type PlaysetNPCGMDetailsInput,
  type PlaysetNPCGMDetailsTableRow,
} from "./_getRef";

/**
 * Writes one playset NPC's GM details (#364), creating its single
 * details row on first write, and returns the row as it now stands.
 * Only the fields given are sent. Row-level security allows the write
 * only for the playset's creator. Any failure throws and takes the
 * usual generic message.
 */
export const setPlaysetNPCGMDetails = createApiFunction<
  { npcId: string } & PlaysetNPCGMDetailsInput,
  PlaysetNPCGMDetailsTableRow
>(async (params) => {
  const { npcId, ...input } = params;
  const columns = playsetNPCGMDetailsInputToColumns(input);
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_NPC_GM_DETAILS_TABLE)
    .upsert({ npc_id: npcId, ...columns }, { onConflict: "npc_id" })
    .select(PLAYSET_NPC_GM_DETAILS_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetNPCGMDetailsRow(data);
  if (!row) {
    throw new Error("Failed to save playset NPC GM details.");
  }
  return row;
}, "Failed to save playset NPC GM details.");
