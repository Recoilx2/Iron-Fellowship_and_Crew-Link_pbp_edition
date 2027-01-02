import { Unsubscribe } from "api-calls/helpers.type";
import { useEffect } from "react";
import { useStore } from "stores/store";

/**
 * Follows the world's threats — every row for a world GM, the revealed
 * ones for a player — and, for a world GM alone, their GM details
 * (#880). A player's page never starts the details listener, so no
 * player joins a GM topic or reads the GM-only table; a GM whose check
 * lands late starts it when `isWorldGM` turns true.
 */
export function useListenToWorldThreats(isWorldGM: boolean) {
  const worldId = useStore(
    (store) => store.worlds.currentWorld.currentWorldId
  );
  const subscribe = useStore(
    (store) => store.worlds.currentWorld.currentWorldThreats.subscribe
  );
  const subscribeToGMDetails = useStore(
    (store) =>
      store.worlds.currentWorld.currentWorldThreats.subscribeToGMDetails
  );

  useEffect(() => {
    let unsubscribe: Unsubscribe;

    if (worldId) {
      unsubscribe = subscribe(worldId, isWorldGM);
    }

    return () => {
      unsubscribe && unsubscribe();
    };
  }, [worldId, isWorldGM, subscribe]);

  useEffect(() => {
    let unsubscribe: Unsubscribe;

    if (worldId && isWorldGM) {
      unsubscribe = subscribeToGMDetails(worldId);
    }

    return () => {
      unsubscribe && unsubscribe();
    };
  }, [worldId, isWorldGM, subscribeToGMDetails]);
}
