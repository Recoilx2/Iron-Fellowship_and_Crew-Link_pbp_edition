import { beforeEach, describe, expect, it, vi } from "vitest";

import { listRulesetChanges } from "api-calls/rulesets/listRulesetChanges";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: listing a ruleset's recorded changes (#322). The
// supabase client is the boundary; each test names the rows the
// database would give and asserts the recorded changes the ruleset
// view acts on, newest first, plus the query it was sent.

const state = {
  response: { data: null, error: null } as {
    data: unknown;
    error: { message: string } | null;
  },
  calls: [] as Array<{
    table: string;
    select: string;
    eq: [string, string];
    order: [string, { ascending: boolean }];
  }>,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = { data: null, error: null };
  state.calls = [];
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => {
      const call = {
        table,
        select: "",
        eq: ["", ""] as [string, string],
        order: ["", { ascending: true }] as [string, { ascending: boolean }],
      };
      state.calls.push(call);
      const chain = {
        select: (columns: string) => {
          call.select = columns;
          return chain;
        },
        eq: (column: string, value: string) => {
          call.eq = [column, value];
          return chain;
        },
        order: (column: string, options: { ascending: boolean }) => {
          call.order = [column, options];
          return Promise.resolve(state.response);
        },
      };
      return chain;
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("listRulesetChanges", () => {
  it("reads the ruleset's changes newest first and maps each row", async () => {
    state.response = {
      data: [
        {
          id: "change-2",
          change: {
            kind: "move",
            operation: "remove",
            targetId: "move_2",
            parentId: "moves_1",
            index: 1,
          },
          before_object: { _id: "move_2", name: "Old move" },
          after_object: null,
          undone: true,
          undo_of: null,
          applied_by: "user-1",
          created_at: "2026-12-15T14:00:00.000Z",
        },
        {
          id: "change-1",
          change: {
            kind: "setting",
            operation: "edit",
            targetId: "actionTotalCap",
            value: 8,
          },
          before_object: 12,
          after_object: 8,
          undone: false,
          undo_of: "change-0",
          created_at: "2026-12-15T13:00:00.000Z",
        },
      ],
      error: null,
    };

    await expect(
      listRulesetChanges({ rulesetId: "ruleset-1" })
    ).resolves.toEqual([
      {
        id: "change-2",
        change: {
          kind: "move",
          operation: "remove",
          targetId: "move_2",
          parentId: "moves_1",
          index: 1,
        },
        before: { _id: "move_2", name: "Old move" },
        after: null,
        undone: true,
        undoOf: null,
        appliedBy: "user-1",
        createdAt: "2026-12-15T14:00:00.000Z",
      },
      {
        id: "change-1",
        change: {
          kind: "setting",
          operation: "edit",
          targetId: "actionTotalCap",
          value: 8,
        },
        before: 12,
        after: 8,
        undone: false,
        undoOf: "change-0",
        appliedBy: null,
        createdAt: "2026-12-15T13:00:00.000Z",
      },
    ]);
    expect(state.calls).toEqual([
      {
        table: "ruleset_changes",
        select:
          "id,change,before_object,after_object,undone,undo_of,applied_by,created_at",
        eq: ["ruleset_id", "ruleset-1"],
        order: ["created_at", { ascending: false }],
      },
    ]);
  });

  it("reads no changes as an empty list", async () => {
    state.response = { data: [], error: null };

    await expect(
      listRulesetChanges({ rulesetId: "ruleset-1" })
    ).resolves.toEqual([]);
  });

  it("fails with the read error rather than reading as empty", async () => {
    state.response = {
      data: null,
      error: { message: "ruleset_changes request failed: boom" },
    };

    await expect(
      listRulesetChanges({ rulesetId: "ruleset-1" })
    ).rejects.toThrow(/boom/);
  });
});
