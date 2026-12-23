import { CreateSliceType } from "stores/store.type";
import { PlotStepsSlice } from "./plotSteps.slice.type";
import { defaultPlotStepsSlice } from "./plotSteps.slice.default";
import { listenToPlotSteps } from "api-calls/world/plotSteps/listenToPlotSteps";
import { createPlotStep } from "api-calls/world/plotSteps/createPlotStep";
import { reorderPlotSteps } from "api-calls/world/plotSteps/reorderPlotSteps";
import { updatePlotStep } from "api-calls/world/plotSteps/updatePlotStep";
import { sortedPlotSteps } from "./sortedPlotSteps";
import { logError } from "functions/errorReference";
import type { PlotStep } from "types/PlotStep.type";

/** What the section shows the GM when a tick or a move could not be saved (#673). */
const PLOT_STEP_SAVE_ERROR = "This plot step change couldn't be saved.";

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
  // A tick or a move applies at once, then saves (#673): when the
  // write fails the optimistic change is reverted, the section's
  // error carries the wording the GM sees, and the failure is logged
  // under this slice's name. The failure is fully handled here, so
  // callers do not catch it again.
  updatePlotStep: async (plotStepId, partialPlotStep) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    const previous = getState().worlds.currentWorld.currentWorldPlotSteps
      .plotStepMap[plotStepId];
    const previousStep: PlotStep | undefined = previous
      ? { ...previous }
      : undefined;
    if (previousStep) {
      set((store) => {
        store.worlds.currentWorld.currentWorldPlotSteps.plotStepMap[
          plotStepId
        ] = { ...previousStep, ...partialPlotStep };
      });
    }
    const fail = (error: unknown) => {
      logError("plotSteps.slice", error);
      set((store) => {
        const plotSteps = store.worlds.currentWorld.currentWorldPlotSteps;
        if (previousStep) {
          plotSteps.plotStepMap[plotStepId] = previousStep;
        } else {
          delete plotSteps.plotStepMap[plotStepId];
        }
        plotSteps.error = PLOT_STEP_SAVE_ERROR;
      });
    };
    if (!worldId) {
      fail("No world found");
      return;
    }
    try {
      await updatePlotStep({
        worldId,
        plotStepId,
        plotStep: partialPlotStep,
      });
    } catch (error) {
      fail(error);
      return;
    }
    set((store) => {
      store.worlds.currentWorld.currentWorldPlotSteps.error = undefined;
    });
  },
  reorderPlotSteps: async (orderedPlotStepIds) => {
    const worldId = getState().worlds.currentWorld.currentWorldId;
    const previousMap =
      getState().worlds.currentWorld.currentWorldPlotSteps.plotStepMap;
    const previousSteps: { [key: string]: PlotStep } = {};
    for (const plotStepId of orderedPlotStepIds) {
      const previous = previousMap[plotStepId];
      if (previous) {
        previousSteps[plotStepId] = { ...previous };
      }
    }
    set((store) => {
      const plotStepMap =
        store.worlds.currentWorld.currentWorldPlotSteps.plotStepMap;
      orderedPlotStepIds.forEach((plotStepId, index) => {
        const step = plotStepMap[plotStepId];
        if (step) {
          step.sortOrder = index;
        }
      });
    });
    const fail = (error: unknown) => {
      logError("plotSteps.slice", error);
      set((store) => {
        const plotSteps = store.worlds.currentWorld.currentWorldPlotSteps;
        for (const [plotStepId, step] of Object.entries(previousSteps)) {
          plotSteps.plotStepMap[plotStepId] = step;
        }
        plotSteps.error = PLOT_STEP_SAVE_ERROR;
      });
    };
    if (!worldId) {
      fail("No world found");
      return;
    }
    try {
      await reorderPlotSteps({ worldId, orderedPlotStepIds });
    } catch (error) {
      fail(error);
      return;
    }
    set((store) => {
      store.worlds.currentWorld.currentWorldPlotSteps.error = undefined;
    });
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
