import { Unsubscribe } from "api-calls/helpers.type";
import { listenToWorldItemNotes } from "api-calls/world/listenToWorldItemNotes";

/**
 * Follows one NPC's GM-only notes bytes. Only world GMs receive them;
 * everyone else receives nothing.
 */
export function listenToNPCGMNotes(
  worldId: string,
  npcId: string,
  onNotes: (notes: Uint8Array | undefined) => void,
  onError: (error: string) => void,
  isGM = false
): Unsubscribe {
  return listenToWorldItemNotes(
    "npc",
    npcId,
    true,
    onNotes,
    onError,
    isGM
  );
}
