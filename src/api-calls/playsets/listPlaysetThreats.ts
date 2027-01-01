import { getSupabaseClient } from "config/supabase.config";
import {
  PLAYSET_THREATS_TABLE,
  PLAYSET_THREAT_COLUMNS,
  PLAYSET_THREAT_GM_DETAILS_COLUMNS,
  PLAYSET_THREAT_GM_DETAILS_TABLE,
  readPlaysetThreatGMDetailsRow,
  readPlaysetThreatRow,
  type PlaysetThreatGMDetailsTableRow,
  type PlaysetThreatTableRow,
} from "./adventureKinds/threatKind";

/**
 * One adventure threat with its GM details, as the creator's Threats
 * section reads it (#840): the row (name, rank, menace ticks, what
 * players see, the reveal flag and its order) and its one GM details
 * row (goal, what happens when the track fills, the GM's notes),
 * which a threat saved before its GM details were written has none
 * of. The kind's tables, columns and readers come from its definition
 * (#822), so this module names no column of its own.
 */
export interface PlaysetThreatView {
  threat: PlaysetThreatTableRow;
  gmDetails: PlaysetThreatGMDetailsTableRow | undefined;
}

/**
 * Every threat of one adventure, in the adventure's order (a new
 * threat sorts after the others), each with its GM details -- what the
 * creator's Threats section shows. Row-level security is
 * creator-only, so any other signed-in user reads an empty list. A
 * failed read rejects: callers must not mistake a failure for no
 * threats.
 */
export async function listPlaysetThreats(params: {
  playsetId: string;
}): Promise<PlaysetThreatView[]> {
  const client = getSupabaseClient();
  const { data: threatData, error: threatError } = await client
    .from(PLAYSET_THREATS_TABLE)
    .select(PLAYSET_THREAT_COLUMNS)
    .eq("playset_id", params.playsetId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (threatError) {
    throw new Error(
      `${PLAYSET_THREATS_TABLE} request failed: ${threatError.message}`
    );
  }
  const threats = (threatData ?? [])
    .map(readPlaysetThreatRow)
    .filter((row): row is PlaysetThreatTableRow => row !== undefined);
  if (threats.length === 0) {
    return [];
  }

  const { data: gmData, error: gmError } = await client
    .from(PLAYSET_THREAT_GM_DETAILS_TABLE)
    .select(PLAYSET_THREAT_GM_DETAILS_COLUMNS)
    .in(
      "threat_id",
      threats.map((threat) => threat.id)
    );
  if (gmError) {
    throw new Error(
      `${PLAYSET_THREAT_GM_DETAILS_TABLE} request failed: ${gmError.message}`
    );
  }
  const gmDetailsByThreat = new Map<string, PlaysetThreatGMDetailsTableRow>();
  for (const row of (gmData ?? [])
    .map(readPlaysetThreatGMDetailsRow)
    .filter(
      (row): row is PlaysetThreatGMDetailsTableRow => row !== undefined
    )) {
    gmDetailsByThreat.set(row.threat_id, row);
  }

  return threats.map((threat) => ({
    threat,
    gmDetails: gmDetailsByThreat.get(threat.id),
  }));
}
