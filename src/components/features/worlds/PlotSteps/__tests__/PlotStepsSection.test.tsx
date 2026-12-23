/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import { PlotStepsSection } from "../PlotStepsSection";
import type { PlotStep } from "types/PlotStep.type";

// Seam under test: the world's plot steps section (#370) rendering the
// slice's saved-change error (#673) above the list, so a failed tick
// or move tells the GM even when steps are showing. The revert, error
// recording and logging behind that error are the slice's seam
// (plotSteps.slice.test.ts); this misses the write calls themselves.

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function step(title: string, sortOrder: number): PlotStep {
  return {
    title,
    summary: "",
    details: "",
    sortOrder,
    done: false,
    updatedDate: new Date("2026-01-01T00:00:00Z"),
    createdDate: new Date("2026-01-01T00:00:00Z"),
  };
}

const saveError = "This plot step change couldn't be saved.";
const state = {
  worlds: {
    currentWorld: {
      currentWorldPlotSteps: {
        plotStepMap: {
          "step-1": step("First step", 0),
          "step-2": step("Second step", 1),
        },
        error: saveError as string | undefined,
        updatePlotStep: vi.fn(async () => undefined),
        movePlotStep: vi.fn(async () => undefined),
      },
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (
    selector: (store: typeof state) => unknown
  ) => selector(state),
}));

const theme = createTheme();

describe("PlotStepsSection", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  it("shows the saved-change error above the steps", () => {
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

    expect(container.textContent).toContain(saveError);
    expect(container.textContent).toContain("First step");
    expect(container.textContent).toContain("Second step");
  });
});
