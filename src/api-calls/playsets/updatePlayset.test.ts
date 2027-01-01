import { beforeEach, describe, expect, it, vi } from "vitest";

import { updatePlayset } from "api-calls/playsets/updatePlayset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the updatePlayset API function's payload and public
// result (#828). The supabase client is the boundary; each test names
// the row response the database would give and asserts what the caller
// asked to write -- the sharing switch included, and left alone when
// the caller does not name it.

const updatedRow = {
  id: "playset-1",
  name: "The Drowned Coast",
  creator: "user-A",
  description: "",
  introduction: "",
  content_filter: {},
  suggested_ruleset_id: null,
  use_setting_truths: false,
  shared: true,
  archived_at: null as string | null,
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: "2026-12-20T00:00:00.000Z",
};

interface UpdateResponse {
  data: typeof updatedRow | null;
  error: { message: string } | null;
}

const state = {
  response: { data: updatedRow, error: null } as UpdateResponse,
  payloads: [] as Record<string, unknown>[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = { data: updatedRow, error: null };
  state.payloads = [];
  mockedGetSupabaseClient.mockReturnValue({
    from: () => ({
      update: (payload: Record<string, unknown>) => ({
        eq: () => ({
          select: () => ({
            single: async () => {
              state.payloads.push(payload);
              return state.response;
            },
          }),
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("updatePlayset", () => {
  it("writes the sharing switch and returns the shared row", async () => {
    await expect(
      updatePlayset({ playsetId: "playset-1", shared: true })
    ).resolves.toEqual(updatedRow);

    expect(state.payloads).toEqual([{ shared: true }]);
  });

  it("writes the archived time, and clears it with null, returning the row as it now stands (#830)", async () => {
    const archivedAt = "2027-03-01T00:00:00.000Z";
    state.response = {
      data: { ...updatedRow, archived_at: archivedAt },
      error: null,
    };

    await expect(
      updatePlayset({ playsetId: "playset-1", archivedAt })
    ).resolves.toMatchObject({ archived_at: archivedAt });
    expect(state.payloads).toEqual([{ archived_at: archivedAt }]);

    state.response = { data: updatedRow, error: null };
    await expect(
      updatePlayset({ playsetId: "playset-1", archivedAt: null })
    ).resolves.toMatchObject({ archived_at: null });
    expect(state.payloads).toEqual([
      { archived_at: archivedAt },
      { archived_at: null },
    ]);
  });

  it("leaves the sharing switch alone when the caller does not name it", async () => {
    state.response = { data: { ...updatedRow, shared: false }, error: null };

    await updatePlayset({ playsetId: "playset-1", name: "Renamed Coast" });

    expect(state.payloads).toEqual([{ name: "Renamed Coast" }]);
  });

  it("refuses an update that names nothing without writing", async () => {
    await expect(updatePlayset({ playsetId: "playset-1" })).rejects.toThrow();
    expect(state.payloads).toEqual([]);
  });

  it("fails with the database error when the write is refused", async () => {
    const failure = { message: "no rows" };
    state.response = { data: null, error: failure };

    await expect(
      updatePlayset({ playsetId: "playset-1", shared: true })
    ).rejects.toBe(failure);
  });
});
