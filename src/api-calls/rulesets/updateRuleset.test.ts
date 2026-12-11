import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateRuleset } from "api-calls/rulesets/updateRuleset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the updateRuleset API function's public result (#289),
// the import-over path. The supabase client is the boundary: the row
// level security in the database allows the update only on the caller's
// own user ruleset, so a missing row here fails rather than saving.

const rulesetPackage = {
  _id: "own_ruleset",
  type: "ruleset",
  title: "Replacement Ruleset",
} as unknown as Parameters<typeof updateRuleset>[0]["package"];

interface UpdateResponse {
  data: { id: string } | null;
  error: { message: string } | null;
}

const state = {
  response: { data: { id: "ruleset-1" }, error: null } as UpdateResponse,
  updatedIn: [] as string[],
  payloads: [] as Record<string, unknown>[],
  updatedIds: [] as string[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = { data: { id: "ruleset-1" }, error: null };
  state.updatedIn = [];
  state.payloads = [];
  state.updatedIds = [];
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      update: (payload: Record<string, unknown>) => ({
        eq: (_column: string, id: string) => ({
          select: () => ({
            single: async () => {
              state.updatedIn.push(table);
              state.payloads.push(payload);
              state.updatedIds.push(id);
              return state.response;
            },
          }),
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("updateRuleset", () => {
  it("replaces the named ruleset's name, content and settings and returns its id", async () => {
    await expect(
      updateRuleset({
        rulesetId: "ruleset-1",
        name: "Replacement Ruleset",
        package: rulesetPackage,
        settings: { actionTotalCap: 11 },
      })
    ).resolves.toBe("ruleset-1");

    expect(state.updatedIn).toEqual(["rulesets"]);
    expect(state.updatedIds).toEqual(["ruleset-1"]);
    expect(state.payloads).toEqual([
      {
        name: "Replacement Ruleset",
        content: rulesetPackage,
        settings: { actionTotalCap: 11 },
      },
    ]);
  });

  it("fails with the database error when the update itself fails", async () => {
    const failure = { message: "permission denied" };
    state.response = { data: null, error: failure };

    await expect(
      updateRuleset({
        rulesetId: "ruleset-1",
        name: "Replacement Ruleset",
        package: rulesetPackage,
        settings: {},
      })
    ).rejects.toBe(failure);
  });
});
