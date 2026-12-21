import { describe, expect, it } from "vitest";

import { PlotStep } from "types/PlotStep.type";
import { sortedPlotSteps } from "./sortedPlotSteps";

function step(sortOrder: number, created: string): PlotStep {
  return {
    title: `step ${sortOrder}`,
    summary: "",
    details: "",
    sortOrder,
    done: false,
    createdDate: new Date(created),
    updatedDate: new Date(created),
  };
}

describe("sortedPlotSteps", () => {
  it("orders by sort_order, then creation", () => {
    const older = step(10, "2026-12-20T09:00:00.000Z");
    const newer = step(10, "2026-12-20T10:00:00.000Z");
    const first = step(0, "2026-12-20T11:00:00.000Z");
    expect(
      sortedPlotSteps({ c: newer, a: older, b: first }).map(
        (entry) => entry.id
      )
    ).toEqual(["b", "a", "c"]);
  });
});
