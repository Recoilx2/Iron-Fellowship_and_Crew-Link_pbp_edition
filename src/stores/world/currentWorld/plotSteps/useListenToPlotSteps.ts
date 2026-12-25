import { Unsubscribe } from "api-calls/helpers.type";
import { useEffect } from "react";
import { useStore } from "stores/store";

export function useListenToPlotSteps() {
  const worldId = useStore((store) => store.worlds.currentWorld.currentWorldId);
  const listenToPlotSteps = useStore(
    (store) => store.worlds.currentWorld.currentWorldPlotSteps.subscribe
  );

  useEffect(() => {
    let unsubscribe: Unsubscribe;

    if (worldId) {
      unsubscribe = listenToPlotSteps(worldId);
    }

    return () => {
      unsubscribe && unsubscribe();
    };
  }, [worldId, listenToPlotSteps]);
}
