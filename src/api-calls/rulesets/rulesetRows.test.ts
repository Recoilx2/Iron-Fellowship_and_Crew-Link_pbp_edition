import { beforeEach, describe, expect, it, vi } from "vitest";

import { listRulesetRows } from "api-calls/rulesets/listRulesetRows";
import { getRulesetRow } from "api-calls/rulesets/getRulesetRow";
import { getRulesetRowByDataswornId } from "api-calls/rulesets/getRulesetRowByDataswornId";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the rulesets data calls' public results. The supabase
// client is the boundary; a database error must reject, never read as an
// empty catalogue or a missing row (#455).

interface RowResponse {
  data: unknown[] | Record<string, unknown> | null;
  error: { message: string } | null;
}

const state = {
  listResponse: { data: [], error: null } as RowResponse,
  rowResponse: { data: null, error: null } as RowResponse,
  selectedFrom: [] as string[],
  selectedColumns: [] as string[],
  queriedIds: [] as string[],
  queriedColumns: [] as string[],
  orderedColumns: [] as string[],
  orderedAscending: [] as boolean[],
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.listResponse = { data: [], error: null };
  state.rowResponse = { data: null, error: null };
  state.selectedFrom = [];
  state.selectedColumns = [];
  state.queriedIds = [];
  state.queriedColumns = [];
  state.orderedColumns = [];
  state.orderedAscending = [];
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      select: (columns: string) => {
        state.selectedFrom.push(table);
        state.selectedColumns.push(columns);
        const builder = {
          eq: (column: string, id: string) => {
            state.queriedColumns.push(column);
            state.queriedIds.push(id);
            return builder;
          },
          order: (column: string, options?: { ascending?: boolean }) => {
            state.orderedColumns.push(column);
            state.orderedAscending.push(options?.ascending ?? true);
            return builder;
          },
          limit: () => builder,
          maybeSingle: async () => state.rowResponse,
          then: (
            resolve: (value: RowResponse) => void,
            reject?: (reason: unknown) => void
          ) => Promise.resolve(state.listResponse).then(resolve, reject),
        };
        return builder;
      },
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("listRulesetRows", () => {
  it("returns the shaped rows without selecting content", async () => {
    state.listResponse = {
      data: [
        {
          id: "classic",
          name: "Ironsworn",
          creator: null,
          source: "builtin",
          settings: {},
          copied_from: null,
        },
        { id: 42, name: "Broken" },
      ],
      error: null,
    };

    await expect(listRulesetRows()).resolves.toEqual([
      {
        id: "classic",
        name: "Ironsworn",
        creator: null,
        source: "builtin",
        content: undefined,
        settings: {},
        copied_from: null,
      },
    ]);
    expect(state.selectedFrom).toEqual(["rulesets"]);
    expect(state.selectedColumns[0]).not.toContain("content");
  });

  it("rejects when the read fails", async () => {
    state.listResponse = { data: null, error: { message: "boom" } };

    await expect(listRulesetRows()).rejects.toThrow("boom");
  });
});

describe("getRulesetRow", () => {
  it("returns the shaped row for the named id", async () => {
    state.rowResponse = {
      data: {
        id: "user-1",
        name: "Mine",
        creator: "someone",
        source: "user",
        content: { _id: "mine", type: "ruleset" },
        settings: { actionTotalCap: 12 },
        copied_from: null,
        updated_at: "2026-12-15T12:00:00.000Z",
      },
      error: null,
    };

    await expect(getRulesetRow({ rulesetId: "user-1" })).resolves.toMatchObject({
      id: "user-1",
      name: "Mine",
      source: "user",
      updated_at: "2026-12-15T12:00:00.000Z",
    });
    // The builder page applies proposals from the snapshot this read
    // returns, so the exact updated_at it computed from must be in
    // the selection (#321).
    expect(state.selectedColumns[0]).toContain("updated_at");
    expect(state.queriedIds).toEqual(["user-1"]);
  });

  it("returns undefined for a missing row", async () => {
    state.rowResponse = { data: null, error: null };

    await expect(getRulesetRow({ rulesetId: "nope" })).resolves.toBeUndefined();
  });

  it("rejects when the read fails", async () => {
    state.rowResponse = { data: null, error: { message: "boom" } };

    await expect(getRulesetRow({ rulesetId: "user-1" })).rejects.toThrow("boom");
  });
});

describe("getRulesetRowByDataswornId", () => {
  it("returns the shaped row whose content carries the Datasworn id", async () => {
    state.rowResponse = {
      data: {
        id: "user-1",
        name: "Mine",
        creator: "someone",
        source: "user",
        content: { _id: "mine", type: "ruleset" },
        settings: { actionTotalCap: 12 },
        copied_from: null,
      },
      error: null,
    };

    await expect(
      getRulesetRowByDataswornId({ dataswornId: "mine" }),
    ).resolves.toMatchObject({
      id: "user-1",
      name: "Mine",
      source: "user",
    });
    // The json-path key is the plain identifier `_id`: PostgREST quotes
    // the key itself, so a single-quoted key would never match a row
    // (round-2 review). The live catalogue test proves a row comes back.
    expect(state.queriedColumns).toEqual(["content->>_id"]);
    expect(state.queriedIds).toEqual(["mine"]);
    // Two imports of one file carry one Datasworn id, so the limit-1
    // pick is ordered, earliest row first with the id as tie-break.
    expect(state.orderedColumns).toEqual(["created_at", "id"]);
    expect(state.orderedAscending).toEqual([true, true]);
  });

  it("returns undefined for a missing row", async () => {
    state.rowResponse = { data: null, error: null };

    await expect(
      getRulesetRowByDataswornId({ dataswornId: "nope" }),
    ).resolves.toBeUndefined();
  });

  it("rejects when the read fails", async () => {
    state.rowResponse = { data: null, error: { message: "boom" } };

    await expect(
      getRulesetRowByDataswornId({ dataswornId: "mine" }),
    ).rejects.toThrow("boom");
  });
});
