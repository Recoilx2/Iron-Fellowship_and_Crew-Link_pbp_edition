import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createPlaysetPlotStep,
  reorderPlaysetPlotSteps,
} from "api-calls/playsets/playsetPlotSteps";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the playset plot steps API functions' public
// outcomes (#367). The supabase client is the boundary: a step with
// no title is refused before the client is even asked for, so no
// database call is made; a sound step is inserted as given; a
// reorder naming fewer ids than the playset holds fails before any
// write, so no step moves.
const createdRow = {
  id: "step-1",
  playset_id: "playset-1",
  title: "The tide floods",
  summary: "Water takes the lower streets.",
  details: "Miri knows a way up to the lighthouse.",
  sort_order: 0,
  done: false,
  created_at: "2027-01-05T00:00:00.000Z",
  updated_at: "2027-01-05T00:00:00.000Z",
};

const state = {
  insertedInto: [] as string[],
  payloads: [] as Record<string, unknown>[],
  updatedPayloads: [] as Record<string, unknown>[],
  foundIds: [] as string[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.insertedInto = [];
  state.payloads = [];
  state.updatedPayloads = [];
  state.foundIds = [];
  vi.clearAllMocks();
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      insert: (payload: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            state.insertedInto.push(table);
            state.payloads.push(payload);
            return { data: createdRow, error: null };
          },
        }),
      }),
      select: () => ({
        // The read chain is thenable, as the real builder is: a
        // reorder reads every step id the playset holds straight
        // after the eq.
        eq: () => ({
          in: async () => ({
            data: state.foundIds.map((id) => ({ id })),
            error: null,
          }),
          then: (
            onFulfilled: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown
          ) =>
            Promise.resolve({
              data: state.foundIds.map((id) => ({ id })),
              error: null,
            }).then(onFulfilled, onRejected),
        }),
      }),
      update: (payload: Record<string, unknown>) => ({
        eq: () => ({
          eq: () => ({
            select: async () => {
              state.updatedPayloads.push(payload);
              return { data: [{ id: "step-x" }], error: null };
            },
          }),
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("playset plot steps API", () => {
  it("refuses to create a step with no title, without any database call", async () => {
    await expect(
      createPlaysetPlotStep({ playsetId: "playset-1", title: "  " })
    ).rejects.toThrow(/title/i);

    expect(mockedGetSupabaseClient).not.toHaveBeenCalled();
    expect(state.payloads).toEqual([]);
  });

  it("creates a titled step and returns its row", async () => {
    await expect(
      createPlaysetPlotStep({
        playsetId: "playset-1",
        title: "The tide floods",
        summary: "Water takes the lower streets.",
        details: "Miri knows a way up to the lighthouse.",
        sortOrder: 2,
      })
    ).resolves.toEqual(createdRow);

    expect(state.insertedInto).toEqual(["playset_plot_steps"]);
    expect(state.payloads).toEqual([
      {
        playset_id: "playset-1",
        title: "The tide floods",
        summary: "Water takes the lower streets.",
        details: "Miri knows a way up to the lighthouse.",
        sort_order: 2,
      },
    ]);
  });

  it("refuses a reorder that does not name every step, writing nothing", async () => {
    // The playset holds three steps; a subset reorder would leave
    // the unnamed step standing where it was while its neighbours
    // renumber around it, so it is refused before anything moves.
    state.foundIds = ["step-1", "step-2", "step-3"];

    await expect(
      reorderPlaysetPlotSteps({
        playsetId: "playset-1",
        orderedPlotStepIds: ["step-3", "step-1"],
      })
    ).rejects.toThrow(/reorder/i);
    await expect(
      reorderPlaysetPlotSteps({
        playsetId: "playset-1",
        orderedPlotStepIds: [],
      })
    ).rejects.toThrow(/reorder/i);
    await expect(
      reorderPlaysetPlotSteps({
        playsetId: "playset-1",
        orderedPlotStepIds: ["step-3", "step-1", "step-x"],
      })
    ).rejects.toThrow(/reorder/i);
    await expect(
      reorderPlaysetPlotSteps({
        playsetId: "playset-1",
        orderedPlotStepIds: ["step-1", "step-1", "step-2"],
      })
    ).rejects.toThrow(/reorder/i);

    expect(state.updatedPayloads).toEqual([]);
  });

  it("sets each step's sort order from its place in the given order", async () => {
    state.foundIds = ["step-1", "step-2", "step-3"];

    await reorderPlaysetPlotSteps({
      playsetId: "playset-1",
      orderedPlotStepIds: ["step-3", "step-1", "step-2"],
    });

    expect(state.updatedPayloads).toEqual([
      { sort_order: 0 },
      { sort_order: 1 },
      { sort_order: 2 },
    ]);
  });
});
