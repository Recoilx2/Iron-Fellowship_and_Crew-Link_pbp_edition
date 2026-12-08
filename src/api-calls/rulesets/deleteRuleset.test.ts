import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteRuleset } from "api-calls/rulesets/deleteRuleset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the deleteRuleset API function's public result. The
// supabase client is the boundary; each test names the row response the
// database would give and asserts the outcome the page acts on (#288).

interface DeleteResponse {
  data: Array<{ id: string }> | null;
  error: { code?: string; message: string } | null;
}

const state = {
  response: { data: [{ id: "ruleset-1" }], error: null } as DeleteResponse,
  deletedFrom: [] as string[],
  deletedIds: [] as string[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = { data: [{ id: "ruleset-1" }], error: null };
  state.deletedFrom = [];
  state.deletedIds = [];
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      delete: () => ({
        eq: (_column: string, id: string) => ({
          select: async () => {
            state.deletedFrom.push(table);
            state.deletedIds.push(id);
            return state.response;
          },
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("deleteRuleset", () => {
  it("deletes the named ruleset row and reports it deleted", async () => {
    await expect(
      deleteRuleset({ rulesetId: "ruleset-1" })
    ).resolves.toBe("deleted");
    expect(state.deletedFrom).toEqual(["rulesets"]);
    expect(state.deletedIds).toEqual(["ruleset-1"]);
  });

  it("reports in-use when the database refuses the delete for a foreign key", async () => {
    state.response = {
      data: null,
      error: {
        code: "23503",
        message:
          'update or delete on table "rulesets" violates foreign key constraint "campaigns_ruleset_id_fkey"',
      },
    };

    await expect(
      deleteRuleset({ rulesetId: "ruleset-1" })
    ).resolves.toBe("in-use");
  });

  it("fails when no row was deleted, as another user's ruleset would be", async () => {
    state.response = { data: [], error: null };

    await expect(deleteRuleset({ rulesetId: "ruleset-1" })).rejects.toBeTruthy();
  });

  it("fails with the database error when the delete itself fails", async () => {
    const failure = { code: "42501", message: "permission denied" };
    state.response = { data: null, error: failure };

    await expect(deleteRuleset({ rulesetId: "ruleset-1" })).rejects.toBe(
      failure
    );
  });
});
