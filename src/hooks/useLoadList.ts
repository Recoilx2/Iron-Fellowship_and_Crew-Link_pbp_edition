import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";

/**
 * Loads a whole list once on mount (#389): `items` is null until the
 * first read settles, a failed read leaves `loadFailed` set with an
 * empty list, and `reload` runs the read again (after a create, copy or
 * import). `errorContext` names the caller in the error log; the latest
 * loader and context are the ones a reload uses.
 */
export function useLoadList<Item>(
  loadList: () => Promise<Item[]>,
  errorContext: string
) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadListRef = useRef(loadList);
  const errorContextRef = useRef(errorContext);

  useEffect(() => {
    loadListRef.current = loadList;
    errorContextRef.current = errorContext;
  }, [loadList, errorContext]);

  const reload = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      try {
        const loaded = await loadListRef.current();
        if (!isCancelled()) {
          setLoadFailed(false);
          setItems(loaded);
        }
      } catch (e) {
        logError(errorContextRef.current, e);
        if (!isCancelled()) {
          setLoadFailed(true);
          setItems([]);
        }
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    reload(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [reload]);

  return { items, loadFailed, reload, setItems };
}

/**
 * Asks for the profile documents behind a loaded list's creators, so a
 * list can name who made each item (#389). Runs whenever the list
 * changes; creators whose account is gone contribute no id.
 */
export function useLoadCreatorDocuments<Item extends { creator: string | null }>(
  items: Item[] | null
) {
  const loadUserDocuments = useStore(
    (store) => store.users.loadUserDocuments
  );

  useEffect(() => {
    if (!items) {
      return;
    }
    const creatorIds = items
      .map((item) => item.creator)
      .filter((creator): creator is string => creator !== null);
    if (creatorIds.length > 0) {
      loadUserDocuments(creatorIds);
    }
  }, [items, loadUserDocuments]);
}
