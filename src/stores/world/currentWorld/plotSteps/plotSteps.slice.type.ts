import { Unsubscribe } from "api-calls/helpers.type";
import { NewPlotStep } from "api-calls/world/plotSteps/createPlotStep";
import { PlotStep } from "types/PlotStep.type";

export interface PlotStepsSliceData {
  plotStepMap: { [key: string]: PlotStep };
  error?: string;
  /**
   * Why the last tick or move could not be saved (#673), shown by
   * the plot steps section while the steps themselves stay listed.
   * The change that failed has already been undone in the map.
   */
  actionError?: string;
}

export interface PlotStepsSliceActions {
  subscribe: (worldId: string) => Unsubscribe;

  createPlotStep: (step?: NewPlotStep) => Promise<string>;
  updatePlotStep: (
    plotStepId: string,
    plotStep: Partial<PlotStep>
  ) => Promise<void>;
  reorderPlotSteps: (orderedPlotStepIds: string[]) => Promise<void>;
  movePlotStep: (
    plotStepId: string,
    direction: "up" | "down"
  ) => Promise<void>;

  resetStore: () => void;
}

export type PlotStepsSlice = PlotStepsSliceData & PlotStepsSliceActions;
