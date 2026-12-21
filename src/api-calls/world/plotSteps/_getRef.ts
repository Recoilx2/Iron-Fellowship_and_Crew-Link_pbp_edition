import type {
  PostgresChangePayload,
  RowChange,
} from "api-calls/realtime/listenToRows";
import { applyDocumentUpdate } from "api-calls/applyDocumentUpdate";
import { DocumentUpdate } from "api-calls/helpers.type";
import { PlotStep } from "types/PlotStep.type";

/**
 * Identifiers and row mapping for a world's plot steps. The data
 * layer is the only place that names backend tables and live-update
 * channels; stores, pages and components stay backend-free.
 *
 * Plot steps are wholly GM-only (decision #394): unlike lore or NPCs
 * there is no shared side, so the listener rides postgres_changes
 * and the database filters every row to world GMs.
 */

export const WORLD_PLOT_STEPS_TABLE = "world_plot_steps";

export interface PlotStepRow {
  id: string;
  world_id: string;
  title: string;
  summary: string;
  details: string;
  sort_order: number;
  done: boolean;
  created_at: string;
  updated_at: string;
}

export function constructWorldPlotStepsChannelName(worldId: string): string {
  return `world-plot-steps:${worldId}`;
}

export function constructWorldPlotStepsFilter(worldId: string): string {
  return `world_id=eq.${worldId}`;
}

export function plotStepPayloadToChange(
  payload: PostgresChangePayload<PlotStepRow>
): RowChange<PlotStepRow> | null {
  if (payload.eventType === "DELETE") {
    const old = payload.old as Partial<PlotStepRow>;
    return typeof old.id === "string"
      ? { kind: "remove", key: old.id }
      : null;
  }
  const row = payload.new as Partial<PlotStepRow>;
  return row && typeof row.id === "string"
    ? { kind: "upsert", row: row as PlotStepRow }
    : null;
}

export function plotStepRowToDocument(row: PlotStepRow): PlotStep {
  return {
    title: row.title,
    summary: row.summary,
    details: row.details,
    sortOrder: row.sort_order,
    done: row.done,
    updatedDate: new Date(row.updated_at),
    createdDate: new Date(row.created_at),
  };
}

const plotStepFieldToColumn: Record<string, string> = {
  title: "title",
  summary: "summary",
  details: "details",
  sortOrder: "sort_order",
  done: "done",
};

/**
 * Converts an app-level plot step update into row columns, merging
 * dotted field paths over the current row so no sibling data is lost.
 */
export function plotStepUpdateToColumns(
  row: PlotStepRow,
  update: DocumentUpdate<PlotStep>
): Record<string, unknown> {
  const rowByDocumentField: Record<string, unknown> = {
    title: row.title,
    summary: row.summary,
    details: row.details,
    sortOrder: row.sort_order,
    done: row.done,
  };
  const merged = applyDocumentUpdate(
    rowByDocumentField,
    update as Record<string, unknown>
  );
  const touched = new Set(
    Object.keys(update as Record<string, unknown>).map(
      (path) => path.split(".")[0]
    )
  );
  const columns: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(plotStepFieldToColumn)) {
    if (touched.has(field)) {
      columns[column] = merged[field] ?? null;
    }
  }
  return columns;
}
