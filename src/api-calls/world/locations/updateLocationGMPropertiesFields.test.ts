import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateLocationGMProperties } from "api-calls/world/locations/updateLocationGMProperties";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the GM-details upsert. The location form saves one
// field at a time as `fields: { <key>: value }`; saving one must keep the
// location's other stored fields (#700).
const state = {
  current: null as Record<string, unknown> | null,
  upserted: null as Record<string, unknown> | null,
};

beforeEach(() => {
  state.current = null;
  state.upserted = null;
  vi.mocked(getSupabaseClient).mockReturnValue({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state.current, error: null }),
        }),
      }),
      upsert: (row: Record<string, unknown>) => {
        state.upserted = row;
        return {
          select: async () => ({
            data: [{ location_id: "location-1" }],
            error: null,
          }),
        };
      },
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("updateLocationGMProperties field saves", () => {
  it("keeps the other stored fields when one field is saved", async () => {
    state.current = {
      fields: { descriptor: "Kept", trouble: "Old trouble" },
      descriptor: "Copied descriptor",
    };
    await updateLocationGMProperties({
      worldId: "world-1",
      locationId: "location-1",
      locationGMProperties: { fields: { trouble: "New trouble" } },
    });
    expect(state.upserted?.fields).toEqual({
      descriptor: "Kept",
      trouble: "New trouble",
    });
    expect(state.upserted?.descriptor).toBe("Copied descriptor");
  });

  it("saves a field on a location with no GM details yet", async () => {
    await updateLocationGMProperties({
      worldId: "world-1",
      locationId: "location-1",
      locationGMProperties: { fields: { descriptor: "First" } },
    });
    expect(state.upserted?.fields).toEqual({ descriptor: "First" });
  });
});
