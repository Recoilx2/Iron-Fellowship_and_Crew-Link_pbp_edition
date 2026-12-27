import { Unsubscribe } from "api-calls/helpers.type";
import { useEffect } from "react";
import { useStore } from "stores/store";

/**
 * Follows the world's plot steps, but only for a world GM (#685): plot
 * steps are GM-only end to end, so a player's page never starts the
 * listener -- no denied GM-topic join and no reads of the GM-only table.
 * A GM whose check lands late starts it when `isWorldGM` turns true.
 */
export function useListenToPlotSteps(isWorldGM: boolean) {
  const worldId = useStore((store) => store.worlds.currentWorld.currentWorldId);
  const listenToPlotSteps = useStore(
    (store) => store.worlds.currentWorld.currentWorldPlotSteps.subscribe
  );

  useEffect(() => {
    let unsubscribe: Unsubscribe;

    if (worldId && isWorldGM) {
      unsubscribe = listenToPlotSteps(worldId);
    }

    return () => {
      unsubscribe && unsubscribe();
    };
  }, [worldId, isWorldGM, listenToPlotSteps]);
}
