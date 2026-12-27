import { beforeEach, describe, expect, it, vi } from "vitest";

import { renameRuleset } from "api-calls/rulesets/renameRuleset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the renameRuleset API function's public result (#736).
// The supabase client is the boundary: row-level security allows the
// update only on the caller's own user ruleset. Renaming is a plain name
// update, so the request carries the name and nothing else: never the
// content or the settings.

interface UpdateResponse {
  data: { id: string; name: string; updated_at: string } | null;
  error: { message: string } | null;
}

const state = {
  response: {
    data: {
      id: "ruleset-1",
      name: "Saltmere rules v2",
      updated_at: "2026-12-27T10:00:00.000Z",
    },
    error: null,
  } as UpdateResponse,
  updatedIn: [] as string[],
  payloads: [] as Record<string, unknown>[],
  updatedIds: [] as string[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = {
    data: {
      id: "ruleset-1",
      name: "Saltmere rules v2",
      updated_at: "2026-12-27T10:00:00.000Z",
    },
    error: null,
  };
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

describe("renameRuleset", () => {
  it("writes only the name of the named ruleset and returns its new updated_at", async () => {
    await expect(
      renameRuleset({ rulesetId: "ruleset-1", name: "Saltmere rules v2" })
    ).resolves.toEqual({
      id: "ruleset-1",
      name: "Saltmere rules v2",
      updatedAt: "2026-12-27T10:00:00.000Z",
    });

    expect(state.updatedIn).toEqual(["rulesets"]);
    expect(state.updatedIds).toEqual(["ruleset-1"]);
    // Name only: no content, no settings in the request.
    expect(state.payloads).toEqual([{ name: "Saltmere rules v2" }]);
    expect(Object.keys(state.payloads[0] ?? {})).toEqual(["name"]);
  });

  it("fails with the database error when the update itself fails", async () => {
    const failure = { message: "permission denied" };
    state.response = { data: null, error: failure };

    await expect(
      renameRuleset({ rulesetId: "ruleset-1", name: "Saltmere rules v2" })
    ).rejects.toBe(failure);
  });

  it("fails when no row came back", async () => {
    state.response = { data: null, error: null };

    await expect(
      renameRuleset({ rulesetId: "ruleset-1", name: "Saltmere rules v2" })
    ).rejects.toThrow("Failed to rename ruleset.");
  });
});
