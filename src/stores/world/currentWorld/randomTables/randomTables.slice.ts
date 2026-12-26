import { CreateSliceType } from "stores/store.type";
import { RandomTablesSlice } from "./randomTables.slice.type";
import { defaultRandomTablesSlice } from "./randomTables.slice.default";
import { listenToWorldRandomTables } from "api-calls/world/worldRandomTables";
import { currentUserIsGm } from "stores/currentUserIsGm";

/**
 * The loaded world's random tables (#369): the listener from #390
 * fills the map with the tables the viewer may read (row-level
 * security keeps a player's hidden tables out), and each change
 * rebuilds the rules so the tables roll as oracles under the world's
 * name without a reload. The parent slice resets this slice when the
 * world changes or unloads, clearing the tables and their group.
 */
export const createRandomTablesSlice: CreateSliceType<RandomTablesSlice> = (
  set,
  getState,
) => ({
  ...defaultRandomTablesSlice,
  subscribe: (currentWorldId: string) => {
    return listenToWorldRandomTables(
      currentWorldId,
      (tables) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldRandomTables.randomTableMap =
            Object.fromEntries(tables.map((table) => [table.id, table]));
          store.worlds.currentWorld.currentWorldRandomTables.error = undefined;
        });
        getState().rules.rebuildRules();
      },
      (error) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldRandomTables.error =
            error instanceof Error ? error.message : String(error);
        });
      },
      currentUserIsGm(getState()),
    );
  },
  resetStore: () => {
    set((store) => {
      store.worlds.currentWorld.currentWorldRandomTables = {
        ...store.worlds.currentWorld.currentWorldRandomTables,
        ...defaultRandomTablesSlice,
      };
    });
  },
});
