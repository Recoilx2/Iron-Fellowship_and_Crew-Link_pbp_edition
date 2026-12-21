import { beforeEach, describe, expect, it, vi } from "vitest";

import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the deletePlaysetNPC API function's public outcome
// (#364). The supabase client is the boundary: the NPC's image folder
// in `playset-images` must be emptied before the row goes.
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
          return { data: [{ name: "miri.png", id: "file-1" }], error: null };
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

describe("deletePlaysetNPC", () => {
  it("removes the NPC's images before deleting its row", async () => {
    await expect(deletePlaysetNPC({ npcId: "npc-1" })).resolves.toBeUndefined();

    expect(state.calls).toEqual([
      "list:playset-images:playset-1/npc-1",
      "remove:playset-1/npc-1/miri.png",
      "deleteRow:npc-1",
    ]);
    expect(state.deletedRows).toEqual(["npc-1"]);
  });

  it("leaves the row standing when removing its images fails", async () => {
    state.removeError = { message: "storage unavailable" };

    await expect(deletePlaysetNPC({ npcId: "npc-1" })).rejects.toBe(
      state.removeError
    );

    expect(state.deletedRows).toEqual([]);
  });
});
