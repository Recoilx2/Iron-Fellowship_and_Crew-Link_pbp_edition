import type { Unsubscribe } from "api-calls/helpers.type";
import type { WorldThreatRow } from "./listenToWorldThreats";
import type { WorldThreatGMDetailsRow } from "./listenToWorldThreatGMDetails";

export interface ThreatsSliceData {
  /**
   * The world's threats by id: every row for a world GM, the revealed
   * ones for a player, whose listener never reads another.
   */
  threatMap: { [key: string]: WorldThreatRow };
  /**
   * The threats' GM details by threat id: empty for a player, who never
   * loads them.
   */
  threatGMDetailsMap: { [key: string]: WorldThreatGMDetailsRow };
  error?: string;
}

export interface ThreatsSliceActions {
  /** `isGM` is the viewer's world-GM answer; only a GM binds the GM topics. */
  subscribe: (worldId: string, isGM: boolean) => Unsubscribe;
  /** The GM details, GM only: a player's page never starts this listener. */
  subscribeToGMDetails: (worldId: string) => Unsubscribe;
  resetStore: () => void;
}

export type ThreatsSlice = ThreatsSliceData & ThreatsSliceActions;
