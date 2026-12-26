import { CurrentWorldSliceData } from "./currentWorld.slice.type";

export const defaultCurrentWorldSlice: Omit<
  CurrentWorldSliceData,
  | "currentWorldLocations"
  | "currentWorldNPCs"
  | "currentWorldLore"
  | "currentWorldPlotSteps"
  | "currentWorldRandomTables"
> = {
  doAnyDocsHaveImages: false,
  currentWorld: undefined,
  currentWorldId: undefined,
};
