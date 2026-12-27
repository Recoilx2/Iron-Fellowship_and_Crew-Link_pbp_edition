import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createPlaysetPlotStep,
  reorderPlaysetPlotSteps,
} from "api-calls/playsets/playsetPlotSteps";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the playset plot steps API functions' public
// outcomes (#367, #684). The supabase client is the boundary: a step
// with no title is refused before the client is even asked for, so no
// database call is made; a sound step is inserted as given; a reorder
// sends every ordered id to the one database call (#684), and a
// database error rejects. The all-or-nothing guarantee and the
// every-step validation live in the database function
// (reorder_playset_plot_steps, #684), proven by the live tests.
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
  rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
  rpcError: null as { message: string } | null,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.insertedInto = [];
  state.payloads = [];
  state.rpcCalls = [];
  state.rpcError = null;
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
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return { data: null, error: state.rpcError };
    },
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

  it("sends every ordered id to the one reorder call", async () => {
    await reorderPlaysetPlotSteps({
      playsetId: "playset-1",
      orderedPlotStepIds: ["step-3", "step-1", "step-2"],
    });

    expect(state.rpcCalls).toEqual([
      {
        fn: "reorder_playset_plot_steps",
        args: {
          p_playset_id: "playset-1",
          p_ordered_ids: ["step-3", "step-1", "step-2"],
        },
      },
    ]);
  });

  it("rejects when the database refuses the reorder", async () => {
    state.rpcError = { message: "a reorder must name every plot step exactly once" };

    await expect(
      reorderPlaysetPlotSteps({
        playsetId: "playset-1",
        orderedPlotStepIds: ["step-3", "step-1"],
      })
    ).rejects.toThrow(/reorder/i);
  });
});
