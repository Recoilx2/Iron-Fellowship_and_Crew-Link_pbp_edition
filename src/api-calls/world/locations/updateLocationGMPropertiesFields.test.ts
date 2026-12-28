import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateLocationGMProperties } from "api-calls/world/locations/updateLocationGMProperties";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the GM-details save passes one field at a time
// to the database merge (#988, formerly the client read-merge of
// #700). Unmentioned fields go as null so the database statement
// keeps what is stored; the merge itself is proven live in
// worlds.live.test.ts.
const state = {
  calls: [] as Array<[string, Record<string, unknown>]>,
};

beforeEach(() => {
  state.calls = [];
  vi.mocked(getSupabaseClient).mockReturnValue({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.calls.push([fn, args]);
      return { data: null, error: null };
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("updateLocationGMProperties field saves", () => {
  it("sends only the field being saved, leaving the rest to the stored row", async () => {
    await updateLocationGMProperties({
      worldId: "world-1",
      locationId: "location-1",
      locationGMProperties: { fields: { trouble: "New trouble" } },
    });
    expect(state.calls).toEqual([
      [
        "update_world_location_gm_details",
        {
          p_location_id: "location-1",
          p_fields: { trouble: "New trouble" },
          p_descriptor: null,
          p_trouble: null,
          p_location_features: null,
        },
      ],
    ]);
  });

  it("sends a cleared field as an empty string, not as absent", async () => {
    await updateLocationGMProperties({
      worldId: "world-1",
      locationId: "location-1",
      locationGMProperties: { fields: { descriptor: "" } },
    });
    expect(state.calls[0][1].p_fields).toEqual({ descriptor: "" });
  });
});
