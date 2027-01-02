import { WorldThreatRow, compareThreats } from "./listenToWorldThreats";

/**
 * The world's threats in their stored order: the order, then the older
 * one first, then the id (see `compareThreats`).
 */
export function sortedThreats(threatMap: {
  [key: string]: WorldThreatRow;
}): WorldThreatRow[] {
  return Object.values(threatMap).sort(compareThreats);
}
