import { beforeEach, describe, expect, it, vi } from "vitest";

import { reorderPlotSteps } from "api-calls/world/plotSteps/reorderPlotSteps";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the world plot steps reorder's public outcome
// (#636, #684). The supabase client is the boundary: the reorder now
// runs as one database call, so the test asserts the ids sent to that
// call and that a database error rejects. The all-or-nothing guarantee
// and the every-step validation live in the database function
// (reorder_world_plot_steps, #684), proven by the live tests.
const state = {
  rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
  rpcError: null as { message: string } | null,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.rpcCalls = [];
  state.rpcError = null;
  vi.clearAllMocks();
  mockedGetSupabaseClient.mockReturnValue({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return { data: null, error: state.rpcError };
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("world plot step reorder", () => {
  it("sends every ordered id to the one reorder call", async () => {
    await reorderPlotSteps({
      worldId: "world-1",
      orderedPlotStepIds: ["step-3", "step-1", "step-2"],
    });

    expect(state.rpcCalls).toEqual([
      {
        fn: "reorder_world_plot_steps",
        args: {
          p_world_id: "world-1",
          p_ordered_ids: ["step-3", "step-1", "step-2"],
        },
      },
    ]);
  });

  it("rejects when the database refuses the reorder", async () => {
    state.rpcError = { message: "a reorder must name every plot step exactly once" };

    await expect(
      reorderPlotSteps({
        worldId: "world-1",
        orderedPlotStepIds: ["step-3", "step-1"],
      })
    ).rejects.toThrow(/reorder/i);
  });
});
