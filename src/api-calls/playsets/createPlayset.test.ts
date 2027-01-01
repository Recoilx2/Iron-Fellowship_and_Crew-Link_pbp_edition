import { beforeEach, describe, expect, it, vi } from "vitest";

import { createPlayset } from "api-calls/playsets/createPlayset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the createPlayset API function's public result (#389).
// The supabase client is the boundary; each test names the row response
// the database would give and asserts the outcome the page acts on, plus
// the row the caller asked to save (a playset created by the caller).

const createdRow = {
  id: "playset-1",
  name: "My Playset",
  creator: "user-A",
  description: "",
  introduction: "",
  content_filter: {},
  suggested_ruleset_id: null,
  use_setting_truths: false,
  shared: false,
  archived_at: null,
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: "2026-12-20T00:00:00.000Z",
};

interface InsertResponse {
  data: typeof createdRow | null;
  error: { message: string } | null;
}

const state = {
  response: { data: createdRow, error: null } as InsertResponse,
  insertedInto: [] as string[],
  payloads: [] as Record<string, unknown>[],
  signedIn: true,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = { data: createdRow, error: null };
  state.insertedInto = [];
  state.payloads = [];
  state.signedIn = true;
  mockedGetSupabaseClient.mockReturnValue({
    auth: {
      getUser: async () => ({
        data: { user: state.signedIn ? { id: "user-A" } : null },
        error: null,
      }),
    },
    from: (table: string) => ({
      insert: (payload: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            state.insertedInto.push(table);
            state.payloads.push(payload);
            return state.response;
          },
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("createPlayset", () => {
  it("saves the named playset with the caller as creator and returns its row", async () => {
    await expect(createPlayset({ name: "  My Playset  " })).resolves.toEqual(
      createdRow
    );

    expect(state.insertedInto).toEqual(["playsets"]);
    expect(state.payloads).toEqual([{ name: "My Playset", creator: "user-A" }]);
  });

  it("fails with the database error when the insert itself fails", async () => {
    const failure = { message: "permission denied" };
    state.response = { data: null, error: failure };

    await expect(createPlayset({ name: "My Playset" })).rejects.toBe(failure);
  });

  it("refuses to create when nobody is signed in instead of hitting RLS", async () => {
    state.signedIn = false;

    await expect(createPlayset({ name: "My Playset" })).rejects.toThrow();
    expect(state.payloads).toEqual([]);
  });

  it("refuses a blank name without inserting", async () => {
    await expect(createPlayset({ name: "   " })).rejects.toThrow();
    expect(state.payloads).toEqual([]);
  });
});
