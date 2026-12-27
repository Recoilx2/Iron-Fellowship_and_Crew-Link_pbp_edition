import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlotStep } from "types/PlotStep.type";
import { createPlotStepsSlice } from "./plotSteps.slice";
import { sortedPlotSteps } from "./sortedPlotSteps";

// Seam under test: the current world's plot steps slice against the
// plot-step data calls (#370, #673). A tick or a move applies at once
// and, when its save fails, the list goes back to the order and ticks
// it had before, the failure is logged under the plot steps' name,
// and the slice carries the error the section shows the GM. What this
// misses: the section's own rendering (its component test) and the
// data calls themselves (their live tests).

const updatePlotStepApi = vi.hoisted(() => vi.fn());
const reorderPlotStepsApi = vi.hoisted(() => vi.fn());
const listenToPlotStepsApi = vi.hoisted(() => vi.fn(() => () => undefined));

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
  listenToPlotSteps: listenToPlotStepsApi,
}));

function step(
  title: string,
  sortOrder: number,
  done = false,
  createdDay = "01"
): PlotStep {
  return {
    title,
    summary: "",
    details: "",
    sortOrder,
    done,
    createdDate: new Date(`2026-12-${createdDay}T00:00:00.000Z`),
    updatedDate: new Date(`2026-12-${createdDay}T00:00:00.000Z`),
  };
}

type TestSlice = ReturnType<typeof createPlotStepsSlice>;

function makeSlice() {
  const root = {
    worlds: {
      currentWorld: {
        currentWorldId: "world-1",
        currentWorldPlotSteps: undefined as unknown as TestSlice,
      },
    },
  };
  const set = (updater: (store: typeof root) => void) => {
    updater(root);
  };
  const slice = createPlotStepsSlice(
    set as never,
    (() => root) as never,
    undefined as never
  );
  root.worlds.currentWorld.currentWorldPlotSteps = slice;
  slice.plotStepMap = {
    "step-1": step("First beat", 0, false, "01"),
    "step-2": step("Second beat", 1, false, "02"),
  };
  return slice;
}

/** A data call that stays in flight until the test settles it. */
function pendingCall() {
  let rejectCall: (error: unknown) => void = () => undefined;
  const promise = new Promise<void>((_resolve, reject) => {
    rejectCall = reject;
  });
  return { promise, rejectCall };
}

describe("current-world plot steps (#673)", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    updatePlotStepApi.mockReset();
    reorderPlotStepsApi.mockReset();
    listenToPlotStepsApi.mockClear();
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("clears a stale load error when a later read succeeds (#685)", () => {
    const slice = makeSlice();
    slice.subscribe("world-1");
    const calls = listenToPlotStepsApi.mock.calls as unknown[][];
    const onError = calls[0][3] as (error: unknown) => void;
    const onFetched = calls[0][4] as (() => void) | undefined;

    onError(new Error("the read failed"));
    expect(slice.error).toBe("the read failed");

    // The listener hands the slice a success callback (#685); without it
    // the error outlives the failure that caused it, and a world with no
    // steps keeps showing the message after the connection recovers.
    expect(typeof onFetched).toBe("function");
    (onFetched as () => void)();
    expect(slice.error).toBeUndefined();
  });

  it("reverts a tick to undone and carries an error when saving it fails", async () => {
    const slice = makeSlice();
    const pending = pendingCall();
    updatePlotStepApi.mockImplementation(() => pending.promise);

    const saving = slice.updatePlotStep("step-1", { done: true });
    // The tick applies at once, ahead of the save.
    expect(slice.plotStepMap["step-1"]?.done).toBe(true);

    pending.rejectCall(new Error("the save was refused"));
    await saving;

    expect(slice.plotStepMap["step-1"]?.done).toBe(false);
    expect(slice.actionError).toBe("Failed to save the plot step change.");
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("plotSteps.slice"),
      expect.anything()
    );
  });

  it("keeps a tick and clears the error when saving it succeeds", async () => {
    const slice = makeSlice();
    slice.actionError = "Failed to save the plot step change.";
    updatePlotStepApi.mockResolvedValue(undefined);

    await slice.updatePlotStep("step-2", { done: true });

    expect(slice.plotStepMap["step-2"]?.done).toBe(true);
    expect(slice.actionError).toBeUndefined();
  });

  it("reverts a move to the order before it and carries an error when saving it fails", async () => {
    const slice = makeSlice();
    const pending = pendingCall();
    reorderPlotStepsApi.mockImplementation(() => pending.promise);

    const moving = slice.movePlotStep("step-2", "up");
    // The move applies at once, ahead of the save.
    expect(
      sortedPlotSteps(slice.plotStepMap).map((entry) => entry.id)
    ).toEqual(["step-2", "step-1"]);

    pending.rejectCall(new Error("the save was refused"));
    await moving;

    expect(
      sortedPlotSteps(slice.plotStepMap).map((entry) => entry.id)
    ).toEqual(["step-1", "step-2"]);
    expect(slice.plotStepMap["step-1"]?.sortOrder).toBe(0);
    expect(slice.plotStepMap["step-2"]?.sortOrder).toBe(1);
    expect(slice.actionError).toBe("Failed to save the plot step change.");
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("plotSteps.slice"),
      expect.anything()
    );
  });
});
