import { useEffect } from "react";
import { useStore } from "stores/store";

/**
 * Subscribes to the given homebrew collections' content. Callers pass a
 * fresh array on re-renders (store snapshots, form values), so the
 * subscription follows the ids' contents, not the array's identity:
 * resubscribing for the same ids would rebuild the rules for nothing
 * (#287).
 */
export function useListenToHomebrewContent(homebrewIds: string[]) {
  const subscribeToHomebrewContent = useStore(
    (store) => store.homebrew.subscribeToHomebrewContent
  );

  const homebrewIdsKey = JSON.stringify(homebrewIds);

  useEffect(() => {
    const unsubscribe = subscribeToHomebrewContent(
      JSON.parse(homebrewIdsKey) as string[]
    );

    return () => {
      unsubscribe();
    };
  }, [homebrewIdsKey, subscribeToHomebrewContent]);
}
