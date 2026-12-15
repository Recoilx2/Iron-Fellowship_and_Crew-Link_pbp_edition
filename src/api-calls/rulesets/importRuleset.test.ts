import { beforeEach, describe, expect, it, vi } from "vitest";

import { importRuleset } from "api-calls/rulesets/importRuleset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the importRuleset API function's public result (#289).
// The supabase client is the boundary; each test names the row response
// the database would give and asserts the outcome the page acts on, plus
// the row the page asked to save (a user ruleset created by the caller).

const rulesetPackage = {
  _id: "imported_e2e",
  type: "ruleset",
  title: "Imported Ruleset",
} as unknown as Parameters<typeof importRuleset>[0]["package"];

interface InsertResponse {
  data: { id: string } | null;
  error: { message: string } | null;
}

const state = {
  response: { data: { id: "new-row-1" }, error: null } as InsertResponse,
  insertedInto: [] as string[],
  payloads: [] as Record<string, unknown>[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = { data: { id: "new-row-1" }, error: null };
  state.insertedInto = [];
  state.payloads = [];
  mockedGetSupabaseClient.mockReturnValue({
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

describe("importRuleset", () => {
  it("saves the imported file as a new user ruleset created by the caller and returns its id", async () => {
    await expect(
      importRuleset({
        creator: "me",
        name: "Imported Ruleset",
        package: rulesetPackage,
        settings: { actionTotalCap: 12 },
      })
    ).resolves.toBe("new-row-1");

    expect(state.insertedInto).toEqual(["rulesets"]);
    expect(state.payloads).toEqual([
      {
        name: "Imported Ruleset",
        creator: "me",
        source: "user",
        content: rulesetPackage,
        settings: { actionTotalCap: 12 },
      },
    ]);
  });

  it("fails with the database error when the insert itself fails", async () => {
    const failure = { message: "permission denied" };
    state.response = { data: null, error: failure };

    await expect(
      importRuleset({
        creator: "me",
        name: "Imported Ruleset",
        package: rulesetPackage,
        settings: {},
      })
    ).rejects.toBe(failure);
  });
});
