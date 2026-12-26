import { PlotStep } from "types/PlotStep.type";

/**
 * The steps in story order: by sort_order, then by creation, then by
 * id so steps seeded with the same sort_order still list stably.
 */
export function sortedPlotSteps(
  plotStepMap: { [key: string]: PlotStep }
): Array<{ id: string; step: PlotStep }> {
  return Object.entries(plotStepMap)
    .map(([id, step]) => ({ id, step }))
    .sort((a, b) => {
      if (a.step.sortOrder !== b.step.sortOrder) {
        return a.step.sortOrder - b.step.sortOrder;
      }
      const created = a.step.createdDate.getTime() - b.step.createdDate.getTime();
      if (created !== 0) {
        return created;
      }
      return a.id.localeCompare(b.id);
    });
}
