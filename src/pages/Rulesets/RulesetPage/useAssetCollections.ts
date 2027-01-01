import { useMemo } from "react";
import { useStore } from "stores/store";

/**
 * The asset collections the ruleset page lists: each collection that
 * holds assets of its own, with those assets' ids, as the character's
 * asset picker lists them (collections that only enhance another's
 * assets are left out).
 */
export function useAssetCollections() {
  const assetCollectionMap = useStore(
    (store) => store.rules.assetMaps.assetCollectionMap
  );

  return useMemo(
    () =>
      Object.values(assetCollectionMap ?? {})
        .filter((collection) => !collection.enhances)
        .map((collection) => ({
          id: collection._id,
          name: collection.name,
          assetIds: Object.values(collection.contents ?? {}).map(
            (asset) => asset._id
          ),
        }))
        .filter((collection) => collection.assetIds.length > 0),
    [assetCollectionMap]
  );
}
