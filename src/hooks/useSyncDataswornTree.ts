import { Datasworn, IdParser } from "@datasworn-community/core";
import { useEffect } from "react";
import { useDataswornTree } from "./useDataswornTree";

export function syncDataswornTree(
  tree: Record<string, Datasworn.RulesPackage> | undefined,
): void {
  if (tree) {
    IdParser.tree = tree;
  }
}

export function useSyncDataswornTree() {
  const tree = useDataswornTree();

  useEffect(() => {
    syncDataswornTree(tree);
  }, [tree]);
}
