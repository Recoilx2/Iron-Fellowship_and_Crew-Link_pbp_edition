import { beforeEach, describe, expect, it, vi } from "vitest";

import { deletePlaysetLocation } from "api-calls/playsets/deletePlaysetLocation";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the deletePlaysetLocation API function's public
// outcome (#485). The supabase client is the boundary: the location's
// image folder in `playset-images` must be emptied before the row goes.
const state = {
  calls: [] as string[],
  deletedRows: [] as string[],
  removeError: null as { message: string } | null,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.calls = [];
  state.deletedRows = [];
  state.removeError = null;
  mockedGetSupabaseClient.mockReturnValue({
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string) => {
          state.calls.push(`list:${bucket}:${prefix}`);
          return { data: [{ name: "harbour.png", id: "file-1" }], error: null };
        },
        remove: async (paths: string[]) => {
          state.calls.push(`remove:${paths.join(",")}`);
          return { data: [], error: state.removeError };
        },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { playset_id: "playset-1" },
            error: null,
          }),
        }),
      }),
      delete: () => ({
        eq: (_column: string, id: string) => ({
          select: async () => {
            state.calls.push(`deleteRow:${id}`);
            state.deletedRows.push(id);
            return { data: [{ id }], error: null };
          },
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("deletePlaysetLocation", () => {
  it("removes the location's images before deleting its row", async () => {
    await expect(
      deletePlaysetLocation({ locationId: "location-1" })
    ).resolves.toBeUndefined();

    expect(state.calls).toEqual([
      "list:playset-images:playset-1/location-1",
      "remove:playset-1/location-1/harbour.png",
      "deleteRow:location-1",
    ]);
    expect(state.deletedRows).toEqual(["location-1"]);
  });

  it("leaves the row standing when removing its images fails", async () => {
    state.removeError = { message: "storage unavailable" };

    await expect(
      deletePlaysetLocation({ locationId: "location-1" })
    ).rejects.toBe(state.removeError);

    expect(state.deletedRows).toEqual([]);
  });
});
