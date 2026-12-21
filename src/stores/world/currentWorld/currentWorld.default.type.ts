import { CurrentWorldSliceData } from "./currentWorld.slice.type";

export const defaultCurrentWorldSlice: Omit<
  CurrentWorldSliceData,
  | "currentWorldLocations"
  | "currentWorldNPCs"
  | "currentWorldLore"
  | "currentWorldPlotSteps"
> = {
  doAnyDocsHaveImages: false,
  currentWorld: undefined,
  currentWorldId: undefined,
};
