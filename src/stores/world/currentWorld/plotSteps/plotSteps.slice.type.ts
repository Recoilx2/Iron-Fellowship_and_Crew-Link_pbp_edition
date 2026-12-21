import { Unsubscribe } from "api-calls/helpers.type";
import { NewPlotStep } from "api-calls/world/plotSteps/createPlotStep";
import { PlotStep } from "types/PlotStep.type";

export interface PlotStepsSliceData {
  plotStepMap: { [key: string]: PlotStep };
  loading: boolean;
  error?: string;
}

export interface PlotStepsSliceActions {
  subscribe: (worldId: string) => Unsubscribe;

  createPlotStep: (step?: NewPlotStep) => Promise<string>;
  updatePlotStep: (
    plotStepId: string,
    plotStep: Partial<PlotStep>
  ) => Promise<void>;
  deletePlotStep: (plotStepId: string) => Promise<void>;
  reorderPlotSteps: (orderedPlotStepIds: string[]) => Promise<void>;
  movePlotStep: (
    plotStepId: string,
    direction: "up" | "down"
  ) => Promise<void>;

  resetStore: () => void;
}

export type PlotStepsSlice = PlotStepsSliceData & PlotStepsSliceActions;
