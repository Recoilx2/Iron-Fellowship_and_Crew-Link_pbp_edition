import { CreateSliceType } from "stores/store.type";
import { PlotStepsSlice } from "./plotSteps.slice.type";
import { defaultPlotStepsSlice } from "./plotSteps.slice.default";
import { listenToPlotSteps } from "api-calls/world/plotSteps/listenToPlotSteps";
import { createPlotStep } from "api-calls/world/plotSteps/createPlotStep";
import { reorderPlotSteps } from "api-calls/world/plotSteps/reorderPlotSteps";
import { updatePlotStep } from "api-calls/world/plotSteps/updatePlotStep";
import { logError } from "functions/errorReference";
import { sortedPlotSteps } from "./sortedPlotSteps";

/**
 * What the GM is told when a tick or a move could not be saved
 * (#673): the change has been undone, so the list shows the steps
 * as they were and this message says the save did not land.
 */
const ACTION_ERROR = "Failed to save the plot step change.";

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
      },
      // A later successful read clears a stale load error (#685): the
      // section stops showing "could not be loaded" once the steps load
      // again, even when the world has no steps to list.
      () => {
        set((store) => {
          store.worlds.currentWorld.currentWorldPlotSteps.error = undefined;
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
  updatePlotStep: async (plotStepId, partialPlotStep) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    if (!worldId) {
      // Handled like a failed save, so callers need no catch (#673 review).
      logError("plotSteps.slice updatePlotStep", "No world found");
      set((store) => {
        store.worlds.currentWorld.currentWorldPlotSteps.actionError =
          ACTION_ERROR;
      });
      return;
    }
    // Apply at once, then save (#673): a failed save puts the step
    // back as it was, logs the failure and carries the message the
    // section shows, instead of leaving the change silently undone.
    const previous =
      getState().worlds.currentWorld.currentWorldPlotSteps.plotStepMap[
        plotStepId
      ];
    set((store) => {
      const plotSteps = store.worlds.currentWorld.currentWorldPlotSteps;
      if (plotSteps.plotStepMap[plotStepId]) {
        plotSteps.plotStepMap[plotStepId] = {
          ...plotSteps.plotStepMap[plotStepId],
          ...partialPlotStep,
        };
      }
      plotSteps.actionError = undefined;
    });
    try {
      await updatePlotStep({
        worldId,
        plotStepId,
        plotStep: partialPlotStep,
      });
    } catch (error) {
      logError("plotSteps.slice updatePlotStep", error);
      set((store) => {
        const plotSteps = store.worlds.currentWorld.currentWorldPlotSteps;
        if (previous) {
          plotSteps.plotStepMap[plotStepId] = previous;
        }
        plotSteps.actionError = ACTION_ERROR;
      });
    }
  },
  reorderPlotSteps: async (orderedPlotStepIds) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    if (!worldId) {
      // Handled like a failed save, so callers need no catch (#673 review).
      logError("plotSteps.slice reorderPlotSteps", "No world found");
      set((store) => {
        store.worlds.currentWorld.currentWorldPlotSteps.actionError =
          ACTION_ERROR;
      });
      return;
    }
    // Apply at once, then save (#673): a failed save restores every
    // step's place, logs the failure and carries the message the
    // section shows, instead of leaving the order silently stale.
    const previousSortOrders = new Map<string, number>();
    const currentMap =
      getState().worlds.currentWorld.currentWorldPlotSteps.plotStepMap;
    for (const plotStepId of orderedPlotStepIds) {
      const current = currentMap[plotStepId];
      if (current) {
        previousSortOrders.set(plotStepId, current.sortOrder);
      }
    }
    set((store) => {
      const plotSteps = store.worlds.currentWorld.currentWorldPlotSteps;
      orderedPlotStepIds.forEach((plotStepId, index) => {
        const plotStep = plotSteps.plotStepMap[plotStepId];
        if (plotStep) {
          plotStep.sortOrder = index;
        }
      });
      plotSteps.actionError = undefined;
    });
    try {
      await reorderPlotSteps({ worldId, orderedPlotStepIds });
    } catch (error) {
      logError("plotSteps.slice reorderPlotSteps", error);
      set((store) => {
        const plotSteps = store.worlds.currentWorld.currentWorldPlotSteps;
        for (const [plotStepId, sortOrder] of previousSortOrders) {
          const plotStep = plotSteps.plotStepMap[plotStepId];
          if (plotStep) {
            plotStep.sortOrder = sortOrder;
          }
        }
        plotSteps.actionError = ACTION_ERROR;
      });
    }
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
