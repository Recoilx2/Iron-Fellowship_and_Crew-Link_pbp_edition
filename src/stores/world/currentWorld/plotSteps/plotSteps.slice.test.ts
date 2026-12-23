import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlotStep } from "types/PlotStep.type";
import { createPlotStepsSlice } from "./plotSteps.slice";
import { sortedPlotSteps } from "./sortedPlotSteps";
import type { PlotStepsSlice } from "./plotSteps.slice.type";

// Seam under test: the plot-steps slice (#370, #673) against the plot
// step write calls. A failed tick or move reverts the optimistic
// change, records an error the section can show, and logs under the
// plot steps' name. What this misses: the section's own rendering of
// that error (PlotStepsSection.test.tsx).

const updatePlotStepApi = vi.hoisted(() => vi.fn());
const reorderPlotStepsApi = vi.hoisted(() => vi.fn());

vi.mock("api-calls/world/plotSteps/updatePlotStep", () => ({
  updatePlotStep: updatePlotStepApi,
}));
vi.mock("api-calls/world/plotSteps/reorderPlotSteps", () => ({
  reorderPlotSteps: reorderPlotStepsApi,
}));
vi.mock("api-calls/world/plotSteps/createPlotStep", () => ({
  createPlotStep: vi.fn(),
}));
vi.mock("api-calls/world/plotSteps/listenToPlotSteps", () => ({
  listenToPlotSteps: vi.fn(() => () => undefined),
}));

type TestState = {
  worlds: {
    currentWorld: {
      currentWorldId: string;
      currentWorldPlotSteps: PlotStepsSlice;
    };
  };
};

function step(title: string, sortOrder: number, done = false): PlotStep {
  return {
    title,
    summary: "",
    details: "",
    sortOrder,
    done,
    updatedDate: new Date("2026-01-01T00:00:00Z"),
    createdDate: new Date("2026-01-01T00:00:00Z"),
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createTestSlice() {
  const state = {
    worlds: {
      currentWorld: {
        currentWorldId: "world-1",
        currentWorldPlotSteps: undefined as unknown as PlotStepsSlice,
      },
    },
  } as unknown as TestState;
  const set = (updater: (store: TestState) => void) => {
    updater(state);
  };
  const slice = createPlotStepsSlice(
    set as never,
    (() => state) as never,
    undefined as never
  );
  state.worlds.currentWorld.currentWorldPlotSteps = slice;
  slice.plotStepMap = {
    "step-1": step("First", 0),
    "step-2": step("Second", 1),
    "step-3": step("Third", 2, true),
  };
  return { slice, state };
}

describe("plot steps slice failures (#673)", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    updatePlotStepApi.mockReset();
    reorderPlotStepsApi.mockReset();
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("reverts a failed tick, records an error and logs under the plot steps' name", async () => {
    const { slice } = createTestSlice();
    const pending = deferred();
    updatePlotStepApi.mockReturnValue(pending.promise);

    const saving = slice.updatePlotStep("step-2", { done: true });
    // The optimistic tick shows while the write is in flight.
    expect(slice.plotStepMap["step-2"].done).toBe(true);

    pending.reject(new Error("write failed"));
    await saving;

    expect(slice.plotStepMap["step-2"].done).toBe(false);
    expect(slice.error).toBeTruthy();
    expect(consoleError).toHaveBeenCalledWith(
      "plotSteps.slice",
      expect.objectContaining({ message: "write failed" })
    );
  });

  it("reverts a failed move to the order and ticks before it, records an error and logs", async () => {
    const { slice } = createTestSlice();
    const pending = deferred();
    reorderPlotStepsApi.mockReturnValue(pending.promise);

    const moving = slice.movePlotStep("step-2", "up");
    expect(sortedPlotSteps(slice.plotStepMap).map((entry) => entry.id)).toEqual(
      ["step-2", "step-1", "step-3"]
    );

    pending.reject(new Error("reorder failed"));
    await moving;

    const steps = sortedPlotSteps(slice.plotStepMap);
    expect(steps.map((entry) => entry.id)).toEqual([
      "step-1",
      "step-2",
      "step-3",
    ]);
    expect(steps.map((entry) => entry.step.done)).toEqual([false, false, true]);
    expect(slice.error).toBeTruthy();
    expect(consoleError).toHaveBeenCalledWith(
      "plotSteps.slice",
      expect.objectContaining({ message: "reorder failed" })
    );
  });

  it("keeps the optimistic change and clears the error when the write lands", async () => {
    const { slice } = createTestSlice();
    slice.error = "an earlier failure";
    updatePlotStepApi.mockResolvedValue(undefined);

    await slice.updatePlotStep("step-1", { done: true });

    expect(slice.plotStepMap["step-1"].done).toBe(true);
    expect(slice.error).toBeUndefined();
  });
});
