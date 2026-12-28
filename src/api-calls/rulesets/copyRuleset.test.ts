import { beforeEach, describe, expect, it, vi } from "vitest";

import { copyRuleset } from "api-calls/rulesets/copyRuleset";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the copyRuleset API function's public result (#314).
// The supabase client is the boundary; each test names the row response
// the database would give and asserts the outcome the page acts on, plus
// the row the page asked to save (a user ruleset created by the caller,
// named "Copy of <source>", carrying the source's content and settings
// and pointing back at the source with copied_from).

const sourcePackage = {
  _id: "starforged",
  type: "ruleset",
  title: "Starforged",
  moves: {
    face_danger: { _id: "face_danger", name: "Face Danger" },
  },
} as unknown as Parameters<typeof copyRuleset>[0]["package"];

interface InsertResponse {
  data: { id: string } | null;
  error: { message: string } | null;
}

const state = {
  response: { data: { id: "copy-row-1" }, error: null } as InsertResponse,
  insertedInto: [] as string[],
  payloads: [] as Record<string, unknown>[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = { data: { id: "copy-row-1" }, error: null };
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

describe("copyRuleset", () => {
  it("saves a copy named after the source, created by the caller, carrying its content, settings and copied_from", async () => {
    await expect(
      copyRuleset({
        creator: "me",
        sourceName: "Starforged",
        package: sourcePackage,
        settings: { actionTotalCap: 12 },
        copiedFrom: "starforged",
      })
    ).resolves.toBe("copy-row-1");

    expect(state.insertedInto).toEqual(["rulesets"]);
    expect(state.payloads).toEqual([
      {
        name: "Copy of Starforged",
        creator: "me",
        source: "user",
        content: sourcePackage,
        settings: { actionTotalCap: 12 },
        copied_from: "starforged",
      },
    ]);
  });

  it("saves the copy under the name the caller chose, and nothing else changes", async () => {
    await copyRuleset({
      creator: "me",
      sourceName: "Starforged",
      package: sourcePackage,
      settings: {},
      copiedFrom: null,
      name: "Hearth rules",
    });

    expect(state.payloads).toEqual([
      {
        name: "Hearth rules",
        creator: "me",
        source: "user",
        content: sourcePackage,
        settings: {},
        copied_from: null,
      },
    ]);
  });

  it("fails with the database error when the insert itself fails", async () => {
    const failure = { message: "permission denied" };
    state.response = { data: null, error: failure };

    await expect(
      copyRuleset({
        creator: "me",
        sourceName: "Starforged",
        package: sourcePackage,
        settings: {},
        copiedFrom: "starforged",
      })
    ).rejects.toBe(failure);
  });
});
