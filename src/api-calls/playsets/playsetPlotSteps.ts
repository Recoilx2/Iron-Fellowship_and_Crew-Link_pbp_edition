import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSET_PLOT_STEP_COLUMNS,
  PLAYSET_PLOT_STEPS_TABLE,
  playsetPlotStepInputToColumns,
  readPlaysetPlotStepRow,
  type PlaysetPlotStepInput,
  type PlaysetPlotStepTableRow,
} from "./_getRef";

export type {
  PlaysetPlotStepInput,
  PlaysetPlotStepTableRow,
} from "./_getRef";

/**
 * The playset plot steps API (#367): lists, creates, updates,
 * deletes and reorders one playset's plot steps. A plot step has no
 * notes, separate GM details row or stored images -- its GM-only
 * details are a column on its own row -- so this module stands
 * alone instead of sharing the item-kind body, as the random tables
 * module does (#366).
 *
 * Every step is creator-only: row-level security lets only the
 * playset's creator read or write these rows, so no other signed-in
 * user ever sees a step (decision #358).
 */

/**
 * Every plot step of one playset (#367), in story order: lowest
 * sort order first, ties broken by creation time. Row-level security
 * is creator-only, so any other signed-in user reads an empty list.
 * A failed read rejects: callers must not mistake a failure for none.
 */
export async function listPlaysetPlotSteps(params: {
  playsetId: string;
}): Promise<PlaysetPlotStepTableRow[]> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_PLOT_STEPS_TABLE)
    .select(PLAYSET_PLOT_STEP_COLUMNS)
    .eq("playset_id", params.playsetId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) {
    throw new Error(
      `${PLAYSET_PLOT_STEPS_TABLE} request failed: ${error.message}`
    );
  }
  return (data ?? [])
    .map(readPlaysetPlotStepRow)
    .filter((row): row is PlaysetPlotStepTableRow => row !== undefined);
}

/**
 * Adds one plot step (#367) to a playset the caller created and
 * returns its row. A step needs a title: a blank one is refused
 * before anything is written. Any other failure throws and takes
 * the usual generic message.
 */
export const createPlaysetPlotStep = createApiFunction<
  { playsetId: string } & PlaysetPlotStepInput,
  PlaysetPlotStepTableRow
>(async (params) => {
  const { playsetId, ...input } = params;
  const title = input.title?.trim() ?? "";
  if (!title) {
    throw new Error("A playset plot step needs a title.");
  }
  const columns = playsetPlotStepInputToColumns({ ...input, title });
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_PLOT_STEPS_TABLE)
    .insert({ playset_id: playsetId, ...columns })
    .select(PLAYSET_PLOT_STEP_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetPlotStepRow(data);
  if (!row) {
    throw new Error("Failed to create playset plot step.");
  }
  return row;
}, "Failed to create playset plot step.");

/**
 * Updates one plot step (#367) and returns the row as it now stands.
 * Only the fields given are sent; a title is trimmed and must not be
 * blank. Row-level security allows the update only on the caller's
 * own playsets.
 */
export const updatePlaysetPlotStep = createApiFunction<
  { plotStepId: string } & PlaysetPlotStepInput,
  PlaysetPlotStepTableRow
>(async (params) => {
  const { plotStepId, ...input } = params;
  if (input.title !== undefined) {
    const title = input.title.trim();
    if (!title) {
      throw new Error("A playset plot step needs a title.");
    }
    input.title = title;
  }
  const columns = playsetPlotStepInputToColumns(input);
  if (Object.keys(columns).length === 0) {
    throw new Error("Nothing to update on the playset plot step.");
  }
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_PLOT_STEPS_TABLE)
    .update(columns)
    .eq("id", plotStepId)
    .select(PLAYSET_PLOT_STEP_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetPlotStepRow(data);
  if (!row) {
    throw new Error("Failed to update playset plot step.");
  }
  return row;
}, "Failed to update playset plot step.");

/**
 * Deletes one plot step (#367) the caller created. A plot step has
 * no stored images, notes or GM details to take with it, so the row
 * goes alone. Row-level security refuses anyone else's row (no row
 * comes back), which fails with the usual generic message.
 */
export const deletePlaysetPlotStep = createApiFunction<
  { plotStepId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_PLOT_STEPS_TABLE)
    .delete()
    .eq("id", params.plotStepId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error("Playset plot step not found");
  }
}, "Failed to delete playset plot step.");

/**
 * Sets each step's sort order from its place in the given order:
 * the first id gets 0, the next 1, and so on (#367). Reordering
 * keeps every step and changes only positions, so the given order
 * must name every step the playset holds, each once: every id the
 * playset holds is read before the first write, and a list that
 * omits a step, names a stranger's step or repeats one fails the
 * reorder before anything moves. The writes themselves then apply
 * in order, one row at a time. Row-level security allows the
 * writes only on the caller's own playsets.
 */
export const reorderPlaysetPlotSteps = createApiFunction<
  { playsetId: string; orderedPlotStepIds: string[] },
  void
>(async (params) => {
  const { playsetId, orderedPlotStepIds } = params;
  const client = getSupabaseClient();
  const { data: held, error: readError } = await client
    .from(PLAYSET_PLOT_STEPS_TABLE)
    .select("id")
    .eq("playset_id", playsetId);
  const heldIds = new Set((held ?? []).map((row) => row.id));
  const namesEveryStep =
    held !== null &&
    !readError &&
    new Set(orderedPlotStepIds).size === orderedPlotStepIds.length &&
    orderedPlotStepIds.length === heldIds.size &&
    orderedPlotStepIds.every((id) => heldIds.has(id));
  if (!namesEveryStep) {
    throw readError ?? new Error("Failed to reorder playset plot steps.");
  }
  for (const [index, plotStepId] of orderedPlotStepIds.entries()) {
    const { data: updated, error } = await client
      .from(PLAYSET_PLOT_STEPS_TABLE)
      .update({ sort_order: index })
      .eq("id", plotStepId)
      .eq("playset_id", playsetId)
      .select("id");
    if (error || !updated || updated.length === 0) {
      throw error ?? new Error("Failed to reorder playset plot steps.");
    }
  }
}, "Failed to reorder playset plot steps.");
