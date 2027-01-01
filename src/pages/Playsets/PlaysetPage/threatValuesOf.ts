import type { ThreatValues } from "components/features/threats/ThreatForm";
import type { PlaysetThreatView } from "api-calls/playsets/listPlaysetThreats";

/**
 * One stored adventure threat back as the form holds it (#840): the
 * row's own fields and its GM details row's, a GM detail never
 * written read as empty, so an edit opens with everything the page
 * shows and saves it back unchanged where the creator changes nothing.
 * The reverse of the section's rows, as `npcProposalOf` is for an NPC.
 */
export function threatValuesOf(view: PlaysetThreatView): ThreatValues {
  const { threat, gmDetails } = view;
  return {
    id: threat.id,
    name: threat.name,
    rank: threat.rank,
    description: threat.description,
    goal: gmDetails?.goal ?? "",
    whenFull: gmDetails?.when_full ?? "",
    notes: gmDetails?.notes ?? "",
    menaceTicks: threat.menace_ticks,
    sharedWithPlayers: threat.shared_with_players,
  };
}
