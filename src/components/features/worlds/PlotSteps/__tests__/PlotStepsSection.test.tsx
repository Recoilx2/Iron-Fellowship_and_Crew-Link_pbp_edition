/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import type { PlotStep } from "types/PlotStep.type";

// Seam under test: the plot steps section (#370) against the store
// slice's carried action error (#673). A failed tick or move has
// already been undone in the slice (its slice test); here the error
// shows above the steps, which stay listed in their order. What this
// misses: the slice's rollback and the data calls (their tests).

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function step(title: string, sortOrder: number, day: string): PlotStep {
  return {
    title,
    summary: "",
    details: "",
    sortOrder,
    done: false,
    createdDate: new Date(`2026-12-${day}T00:00:00.000Z`),
    updatedDate: new Date(`2026-12-${day}T00:00:00.000Z`),
  };
}

const fakeState = vi.hoisted(() => ({
  worlds: {
    currentWorld: {
      currentWorldPlotSteps: {
        plotStepMap: {} as Record<string, PlotStep>,
        error: undefined as string | undefined,
        actionError: undefined as string | undefined,
        updatePlotStep: vi.fn(async () => undefined),
        movePlotStep: vi.fn(async () => undefined),
      },
    },
  },
}));

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof fakeState) => unknown) =>
    selector(fakeState),
}));

import { PlotStepsSection } from "../PlotStepsSection";

const theme = createTheme();

describe("PlotStepsSection", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    fakeState.worlds.currentWorld.currentWorldPlotSteps.plotStepMap = {};
    fakeState.worlds.currentWorld.currentWorldPlotSteps.actionError =
      undefined;
    vi.clearAllMocks();
  });

  function renderSection() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlotStepsSection />
        </ThemeProvider>
      );
    });
    return container;
  }

  it("shows the save error above the steps it kept listed (#673)", () => {
    const plotSteps = fakeState.worlds.currentWorld.currentWorldPlotSteps;
    plotSteps.plotStepMap = {
      "step-1": step("First beat", 0, "01"),
      "step-2": step("Second beat", 1, "02"),
    };
    plotSteps.actionError = "Failed to save the plot step change.";

    const view = renderSection();

    expect(view.textContent).toContain(
      "Failed to save the plot step change."
    );
    const first = view.textContent?.indexOf("First beat") ?? -1;
    const second = view.textContent?.indexOf("Second beat") ?? -1;
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
  });

  it("shows no save error after a change lands (#673)", () => {
    const plotSteps = fakeState.worlds.currentWorld.currentWorldPlotSteps;
    plotSteps.plotStepMap = {
      "step-1": step("First beat", 0, "01"),
    };

    const view = renderSection();

    expect(view.textContent).toContain("First beat");
    expect(view.textContent).not.toContain(
      "Failed to save the plot step change."
    );
  });
});
