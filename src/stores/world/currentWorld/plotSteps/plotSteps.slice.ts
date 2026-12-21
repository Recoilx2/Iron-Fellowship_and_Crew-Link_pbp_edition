import { CreateSliceType } from "stores/store.type";
import { PlotStepsSlice } from "./plotSteps.slice.type";
import { defaultPlotStepsSlice } from "./plotSteps.slice.default";
import { listenToPlotSteps } from "api-calls/world/plotSteps/listenToPlotSteps";
import { createPlotStep } from "api-calls/world/plotSteps/createPlotStep";
import { deletePlotStep } from "api-calls/world/plotSteps/deletePlotStep";
import { reorderPlotSteps } from "api-calls/world/plotSteps/reorderPlotSteps";
import { updatePlotStep } from "api-calls/world/plotSteps/updatePlotStep";
import { sortedPlotSteps } from "./sortedPlotSteps";

export const createPlotStepsSlice: CreateSliceType<PlotStepsSlice> = (
  set,
  getState
) => ({
  ...defaultPlotStepsSlice,
  subscribe: (currentWorldId: string) => {
    return listenToPlotSteps(
      currentWorldId,
      (plotStepId, plotStep) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldPlotSteps.plotStepMap[
            plotStepId
          ] = plotStep;
        });
      },
      (plotStepId) => {
        set((store) => {
          delete store.worlds.currentWorld.currentWorldPlotSteps.plotStepMap[
            plotStepId
          ];
        });
      },
      (error) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldPlotSteps.error =
            error instanceof Error ? error.message : String(error);
        });
      }
    );
  },

  createPlotStep: (step) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    if (!worldId) {
      return new Promise((res, reject) => reject("No world found"));
    }
    return createPlotStep({ worldId, step });
  },
  updatePlotStep: (plotStepId, partialPlotStep) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    if (!worldId) {
      return new Promise((res, reject) => reject("No world found"));
    }
    return updatePlotStep({
      worldId,
      plotStepId,
      plotStep: partialPlotStep,
    });
  },
  deletePlotStep: (plotStepId) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    if (!worldId) {
      return new Promise((res, reject) => reject("No world found"));
    }
    return deletePlotStep({ worldId, plotStepId });
  },
  reorderPlotSteps: (orderedPlotStepIds) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    if (!worldId) {
      return new Promise((res, reject) => reject("No world found"));
    }
    return reorderPlotSteps({ worldId, orderedPlotStepIds });
  },
  movePlotStep: (plotStepId, direction) => {
    const ordered = sortedPlotSteps(
      getState().worlds.currentWorld.currentWorldPlotSteps.plotStepMap
    ).map((entry) => entry.id);
    const index = ordered.indexOf(plotStepId);
    const swapWith = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || swapWith < 0 || swapWith >= ordered.length) {
      return Promise.resolve();
    }
    const reordered = [...ordered];
    [reordered[index], reordered[swapWith]] = [
      reordered[swapWith],
      reordered[index],
    ];
    return getState().worlds.currentWorld.currentWorldPlotSteps.reorderPlotSteps(
      reordered
    );
  },

  resetStore: () => {
    set((store) => {
      store.worlds.currentWorld.currentWorldPlotSteps = {
        ...store.worlds.currentWorld.currentWorldPlotSteps,
        ...defaultPlotStepsSlice,
      };
    });
  },
});
