import { Unsubscribe } from "api-calls/helpers.type";
import { WorldRandomTableRow } from "api-calls/world/worldRandomTables";

export interface RandomTablesSliceData {
  randomTableMap: { [key: string]: WorldRandomTableRow };
  error?: string;
}

export interface RandomTablesSliceActions {
  subscribe: (worldId: string) => Unsubscribe;
  resetStore: () => void;
}

export type RandomTablesSlice = RandomTablesSliceData & RandomTablesSliceActions;
