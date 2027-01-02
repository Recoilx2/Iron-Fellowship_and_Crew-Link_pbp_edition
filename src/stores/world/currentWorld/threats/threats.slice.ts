import { CreateSliceType } from "stores/store.type";
import { ThreatsSlice } from "./threats.slice.type";
import { defaultThreatsSlice } from "./threats.slice.default";
import { listenToWorldThreats } from "./listenToWorldThreats";
import { listenToWorldThreatGMDetails } from "./listenToWorldThreatGMDetails";

/**
 * The loaded world's threats (#880): the listener fills the map with the
 * threats the viewer may read — every row for a world GM, the revealed
 * ones for a player — and each later change (a co-GM adding a threat,
 * marking its menace, revealing it, hiding it again or deleting it) shows
 * at once, with the shared reconcile timer filling any gap. A world GM
 * also follows the threats' GM details, which a player's page never
 * loads (see `useListenToWorldThreats`). The parent slice resets this
 * slice when the world changes or unloads.
 */
export const createThreatsSlice: CreateSliceType<ThreatsSlice> = (set) => ({
  ...defaultThreatsSlice,
  subscribe: (worldId: string, isGM: boolean) => {
    return listenToWorldThreats(
      worldId,
      (threats) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldThreats.threatMap =
            Object.fromEntries(threats.map((threat) => [threat.id, threat]));
          store.worlds.currentWorld.currentWorldThreats.error = undefined;
        });
      },
      (error) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldThreats.error =
            error instanceof Error ? error.message : String(error);
        });
      },
      isGM
    );
  },
  subscribeToGMDetails: (worldId: string) => {
    return listenToWorldThreatGMDetails(
      worldId,
      (details) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldThreats.threatGMDetailsMap =
            Object.fromEntries(details.map((row) => [row.threat_id, row]));
          store.worlds.currentWorld.currentWorldThreats.error = undefined;
        });
      },
      (error) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldThreats.error =
            error instanceof Error ? error.message : String(error);
        });
      }
    );
  },
  resetStore: () => {
    set((store) => {
      store.worlds.currentWorld.currentWorldThreats = {
        ...store.worlds.currentWorld.currentWorldThreats,
        ...defaultThreatsSlice,
      };
    });
  },
});
