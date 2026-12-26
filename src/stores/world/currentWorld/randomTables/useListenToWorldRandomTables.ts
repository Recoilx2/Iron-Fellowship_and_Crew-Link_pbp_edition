import { Unsubscribe } from "api-calls/helpers.type";
import { useEffect } from "react";
import { useStore } from "stores/store";
import { useCurrentUserIsGm } from "hooks/useCurrentUserIsGm";

export function useListenToWorldRandomTables() {
  const worldId = useStore((store) => store.worlds.currentWorld.currentWorldId);
  const isGM = useCurrentUserIsGm();
  const subscribe = useStore(
    (store) => store.worlds.currentWorld.currentWorldRandomTables.subscribe,
  );

  useEffect(() => {
    let unsubscribe: Unsubscribe;

    if (worldId) {
      unsubscribe = subscribe(worldId);
    }

    return () => {
      unsubscribe && unsubscribe();
    };
  }, [worldId, isGM, subscribe]);
}
