import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * One adventure threat as the form saves it (#840): the row's own
 * fields -- its name, rank, what players see, the menace ticks so far
 * and the reveal flag -- and its GM details row's -- the goal, what
 * happens when the track fills and the GM's notes. `id` is the uuid
 * the form chose when it opened, so saving again under it updates that
 * one threat rather than adding a copy.
 */
export interface PlaysetThreatSave {
  id: string;
  name: string;
  rank: string;
  /** The menace track's ticks so far, 0 to 40. */
  menaceTicks: number;
  description: string;
  sharedWithPlayers: boolean;
  goal: string;
  whenFull: string;
  notes: string;
}

/**
 * Saves one adventure threat by hand (#840, user stories 3 and 20):
 * the creator-only database function `save_playset_threat` writes the
 * threat row and its one GM details row in a single transaction, under
 * the form's id, so a lost reply never leaves two threats and anything
 * refused writes nothing. The function checks the caller itself: it
 * refuses anyone but the adventure's creator (42501) and any threat
 * shape it cannot write (23514), naming the problem. The rejection
 * carries the database error so the form can log it and show its
 * reference.
 */
export const savePlaysetThreat = createApiFunction<
  { playsetId: string; threat: PlaysetThreatSave },
  { threatId: string }
>(async (params) => {
  const { threat } = params;
  const { data, error } = await getSupabaseClient().rpc(
    "save_playset_threat",
    {
      p_playset_id: params.playsetId,
      p_threat: {
        id: threat.id,
        name: threat.name,
        rank: threat.rank,
        menaceTicks: threat.menaceTicks,
        description: threat.description,
        sharedWithPlayers: threat.sharedWithPlayers,
        goal: threat.goal,
        whenFull: threat.whenFull,
        notes: threat.notes,
      },
    }
  );
  if (error) {
    throw error;
  }
  const rows = (Array.isArray(data) ? data : []) as Array<{
    saved_threat_id?: unknown;
  }>;
  const row = rows[0];
  if (!row || typeof row.saved_threat_id !== "string") {
    throw new Error("The threat was saved but no saved threat was returned.");
  }
  return { threatId: row.saved_threat_id };
}, "Failed to save the threat to the playset.");
