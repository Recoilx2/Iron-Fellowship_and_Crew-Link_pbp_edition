import { beforeEach, describe, expect, it, vi } from "vitest";

import { deletePlayset } from "api-calls/playsets/deletePlayset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the deletePlayset API function's public outcome (#485).
// The supabase client is the boundary: the playset's image folder in the
// `playset-images` bucket must be emptied before the row goes, and a folder
// that cannot be emptied leaves the row standing.
const state = {
  calls: [] as string[],
  deletedRows: [] as string[],
  removedPaths: [] as string[],
  folders: ["location-1"] as string[],
  filesByFolder: { "location-1": ["map.png"] } as Record<string, string[]>,
  removeError: null as { message: string } | null,
  listError: null as { message: string } | null,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.calls = [];
  state.deletedRows = [];
  state.removedPaths = [];
  state.folders = ["location-1"];
  state.filesByFolder = { "location-1": ["map.png"] };
  state.removeError = null;
  state.listError = null;
  mockedGetSupabaseClient.mockReturnValue({
    storage: {
      from: (bucket: string) => ({
        list: async (
          prefix: string,
          options?: { limit?: number; offset?: number }
        ) => {
          state.calls.push(`list:${bucket}:${prefix}`);
          if (state.listError) {
            return { data: null, error: state.listError };
          }
          const all =
            prefix === "playset-1"
              ? state.folders.map((name) => ({ name, id: null }))
              : (state.filesByFolder[prefix.split("/")[1]] ?? []).map(
                  (name) => ({ name, id: "file-1" })
                );
          const offset = options?.offset ?? 0;
          const limit = options?.limit ?? 100;
          return { data: all.slice(offset, offset + limit), error: null };
        },
        remove: async (paths: string[]) => {
          state.calls.push(`remove:${paths.join(",")}`);
          state.removedPaths = paths;
          return { data: [], error: state.removeError };
        },
      }),
    },
    from: () => ({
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

describe("deletePlayset", () => {
  it("removes every object under the playset's folder before deleting the row", async () => {
    await expect(
      deletePlayset({ playsetId: "playset-1" })
    ).resolves.toBeUndefined();

    expect(state.calls).toEqual([
      "list:playset-images:playset-1",
      "list:playset-images:playset-1/location-1",
      "remove:playset-1/location-1/map.png",
      "deleteRow:playset-1",
    ]);
    expect(state.deletedRows).toEqual(["playset-1"]);
  });

  it("removes objects past the first storage listing page too", async () => {
    state.folders = Array.from({ length: 101 }, (_, i) => `location-${i}`);
    state.filesByFolder = Object.fromEntries(
      state.folders.map((folder) => [folder, ["map.png"]])
    );

    await expect(
      deletePlayset({ playsetId: "playset-1" })
    ).resolves.toBeUndefined();

    expect(state.removedPaths).toHaveLength(101);
    expect(state.removedPaths[0]).toBe("playset-1/location-0/map.png");
    expect(state.removedPaths[100]).toBe("playset-1/location-100/map.png");
    expect(state.deletedRows).toEqual(["playset-1"]);
    expect(state.calls[state.calls.length - 1]).toBe("deleteRow:playset-1");
  });

  it("leaves the row standing when removing the folder fails", async () => {
    state.removeError = { message: "storage unavailable" };

    await expect(deletePlayset({ playsetId: "playset-1" })).rejects.toBe(
      state.removeError
    );

    expect(state.deletedRows).toEqual([]);
  });

  it("leaves the row standing when listing the folder fails", async () => {
    state.listError = { message: "storage unavailable" };

    await expect(deletePlayset({ playsetId: "playset-1" })).rejects.toBe(
      state.listError
    );

    expect(state.deletedRows).toEqual([]);
  });
});
