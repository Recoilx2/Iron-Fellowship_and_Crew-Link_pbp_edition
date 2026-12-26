import { beforeEach, describe, expect, it, vi } from "vitest";

import { reorderPlotSteps } from "api-calls/world/plotSteps/reorderPlotSteps";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the world plot steps reorder's public outcome
// (#636). The supabase client is the boundary: the world holds
// three steps, and a reorder naming only a subset of them (or
// none) must fail before any write, so no step renumbers around
// an unnamed neighbour; a reorder naming every step once sets
// each sort order from its place in the given order.
const state = {
  heldIds: [] as string[],
  updatedPayloads: [] as Record<string, unknown>[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.heldIds = [];
  state.updatedPayloads = [];
  vi.clearAllMocks();
  mockedGetSupabaseClient.mockReturnValue({
    from: () => ({
      select: () => ({
        // The read chain is thenable, as the real builder is: a
        // reorder reads every step id the world holds straight
        // after the eq. The in() tail answers only the held rows
        // it was asked for, as the database would.
        eq: () => ({
          in: async (_column: string, ids: string[]) => ({
            data: state.heldIds
              .filter((id) => ids.includes(id))
              .map((id) => ({ id })),
            error: null,
          }),
          then: (
            onFulfilled: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown
          ) =>
            Promise.resolve({
              data: state.heldIds.map((id) => ({ id })),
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

describe("world plot step reorder", () => {
  it("refuses a reorder that does not name every step, writing nothing", async () => {
    // The world holds three steps; a subset reorder would leave
    // the unnamed step standing where it was while its neighbours
    // renumber around it, so it is refused before anything moves.
    state.heldIds = ["step-1", "step-2", "step-3"];

    await expect(
      reorderPlotSteps({
        worldId: "world-1",
        orderedPlotStepIds: ["step-3", "step-1"],
      })
    ).rejects.toThrow(/reorder/i);
    await expect(
      reorderPlotSteps({
        worldId: "world-1",
        orderedPlotStepIds: [],
      })
    ).rejects.toThrow(/reorder/i);
    await expect(
      reorderPlotSteps({
        worldId: "world-1",
        orderedPlotStepIds: ["step-3", "step-1", "step-x"],
      })
    ).rejects.toThrow(/reorder/i);
    await expect(
      reorderPlotSteps({
        worldId: "world-1",
        orderedPlotStepIds: ["step-1", "step-1", "step-2"],
      })
    ).rejects.toThrow(/reorder/i);

    expect(state.updatedPayloads).toEqual([]);
  });

  it("sets each step's sort order from its place in the given order", async () => {
    state.heldIds = ["step-1", "step-2", "step-3"];

    await reorderPlotSteps({
      worldId: "world-1",
      orderedPlotStepIds: ["step-3", "step-1", "step-2"],
    });

    expect(state.updatedPayloads).toEqual([
      { sort_order: 0 },
      { sort_order: 1 },
      { sort_order: 2 },
    ]);
  });
});
