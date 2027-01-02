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
  | "currentWorldThreats"
> = {
  doAnyDocsHaveImages: false,
  currentWorld: undefined,
  currentWorldId: undefined,
};
