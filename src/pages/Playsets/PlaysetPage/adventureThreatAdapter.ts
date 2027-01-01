import type { ThreatValues } from "components/features/threats/ThreatForm";
import {
  savePlaysetThreat,
  type PlaysetThreatSave,
} from "api-calls/playsets/savePlaysetThreat";

/**
 * The adventure side of the one threat form (#840): its save adapter
 * writes through the creator-only `save_playset_threat` function, for
 * this adventure, under the id the form picked. A campaign's copy of a
 * threat hands the same form its own adapter, so the form itself names
 * neither side. A refusal rejects, so the form stays open and nothing
 * is written.
 */
export function adventureThreatAdapter(playsetId: string): {
  save: (threat: ThreatValues & { id: string }) => Promise<void>;
} {
  return {
    save: async (threat) => {
      const saved: PlaysetThreatSave = {
        id: threat.id,
        name: threat.name,
        rank: threat.rank,
        description: threat.description,
        goal: threat.goal,
        whenFull: threat.whenFull,
        notes: threat.notes,
        menaceTicks: threat.menaceTicks,
        sharedWithPlayers: threat.sharedWithPlayers,
      };
      await savePlaysetThreat({ playsetId, threat: saved });
    },
  };
}
