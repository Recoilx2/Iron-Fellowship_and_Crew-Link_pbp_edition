import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateLocationGMProperties } from "api-calls/world/locations/updateLocationGMProperties";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the GM-details save is one database call (#988).
// The database merges the partial save over the stored row in a
// single statement, so a refused write (a player's save, filtered
// out by RLS) must surface as a rejection instead of resolving.
const state = {
  rpcError: null as { message: string } | null,
  calls: [] as Array<[string, Record<string, unknown>]>,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.rpcError = null;
  state.calls = [];
  mockedGetSupabaseClient.mockReturnValue({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.calls.push([fn, args]);
      return { data: null, error: state.rpcError };
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("updateLocationGMProperties matched-row contract", () => {
  it("resolves when the database save succeeds", async () => {
    await expect(
      updateLocationGMProperties({
        worldId: "world-1",
        locationId: "location-1",
        locationGMProperties: { descriptor: "Updated" },
      })
    ).resolves.toBeUndefined();
    expect(state.calls).toEqual([
      [
        "update_world_location_gm_details",
        {
          p_location_id: "location-1",
          p_fields: null,
          p_descriptor: "Updated",
          p_trouble: null,
          p_location_features: null,
        },
      ],
    ]);
  });

  it("rejects when the database refuses the save", async () => {
    state.rpcError = { message: "row-level security" };
    await expect(
      updateLocationGMProperties({
        worldId: "world-1",
        locationId: "location-1",
        locationGMProperties: { descriptor: "Hijacked" },
      })
    ).rejects.toBeTruthy();
  });
});
