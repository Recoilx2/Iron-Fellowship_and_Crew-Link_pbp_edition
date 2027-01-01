import { CurrentWorldSliceData } from "./currentWorld.slice.type";

export const defaultCurrentWorldSlice: Omit<
  CurrentWorldSliceData,
  | "currentWorldLocations"
  | "currentWorldNPCs"
  | "currentWorldLore"
  | "currentWorldPlotSteps"
  | "currentWorldRandomTables"
  | "currentWorldChapters"
  | "currentWorldScenes"
> = {
  doAnyDocsHaveImages: false,
  currentWorld: undefined,
  currentWorldId: undefined,
};
