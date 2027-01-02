import { Truth, World } from "api-calls/world/_world.type";
import { LocationsSlice } from "./locations/locations.slice.type";
import { NPCsSlice } from "./npcs/npcs.slice.type";
import { LoreSlice } from "./lore/lore.slice.type";
import { PlotStepsSlice } from "./plotSteps/plotSteps.slice.type";
import { RandomTablesSlice } from "./randomTables/randomTables.slice.type";
import { ChaptersSlice } from "./chapters/chapters.slice.type";
import { ScenesSlice } from "./scenes/scenes.slice.type";
import { ThreatsSlice } from "./threats/threats.slice.type";

export interface CurrentWorldSliceData {
  currentWorldId?: string;
  currentWorld?: World;

  doAnyDocsHaveImages: boolean;
  currentWorldLocations: LocationsSlice;
  currentWorldNPCs: NPCsSlice;
  currentWorldLore: LoreSlice;
  currentWorldPlotSteps: PlotStepsSlice;
  currentWorldRandomTables: RandomTablesSlice;
  currentWorldChapters: ChaptersSlice;
  currentWorldScenes: ScenesSlice;
  currentWorldThreats: ThreatsSlice;
}

export interface CurrentWorldSliceActions {
  setCurrentWorldId: (worldId?: string) => void;
  updateCurrentWorld: (partialWorld: Partial<World>) => Promise<void>;
  updateCurrentWorldTruth: (truthKey: string, truth: Truth) => Promise<void>;

  resetStore: () => void;
}

export type CurrentWorldSlice = CurrentWorldSliceData & CurrentWorldSliceActions;
