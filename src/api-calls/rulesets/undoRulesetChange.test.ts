import { beforeEach, describe, expect, it, vi } from "vitest";

import { undoRulesetChange } from "api-calls/rulesets/undoRulesetChange";
import { getSupabaseClient } from "config/supabase.config";
import type { AppliedRulesetChange } from "api-calls/rulesets/listRulesetChanges";
import type {
  RulesetContent,
  RulesetSettings,
} from "../../../supabase/functions/shared/rulesetChanges";

vi.mock("config/supabase.config");

// Seam under test: undoing a recorded ruleset change (#322). The
// supabase RPC behind applyRulesetChange is the boundary; each test
// names the recorded change and the ruleset as it stands, and asserts
// the outcome the ruleset view acts on: the inverse change applied
// through the apply function with undo_of, restoring the recorded
// before — or a refusal when the object has changed since, with
// nothing sent.

const alwaysValid = () => "";

const state = {
  response: {
    data: [
      {
        change_id: "undo-1",
        ruleset_updated_at: "2026-12-15T15:00:00.000Z",
      },
    ],
    error: null,
  } as {
    data: Array<{ change_id: unknown; ruleset_updated_at: unknown }> | null;
    error: { message: string } | null;
  },
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = {
    data: [
      {
        change_id: "undo-1",
        ruleset_updated_at: "2026-12-15T15:00:00.000Z",
      },
    ],
    error: null,
  };
  state.calls = [];
  mockedGetSupabaseClient.mockReturnValue({
    rpc: (name: string, args: Record<string, unknown>) => {
      state.calls.push({ name, args });
      return Promise.resolve(state.response);
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

function movesContent(): RulesetContent {
  return {
    _id: "invented",
    moves: {
      combat: {
        _id: "move_category:invented/combat",
        type: "move_category",
        name: "Combat",
        contents: {
          strike: {
            _id: "move:invented/combat/strike",
            type: "move",
            name: "Strike",
          },
          guard: {
            _id: "move:invented/combat/guard",
            type: "move",
            name: "Guard",
          },
        },
        collections: {},
      },
    },
  };
}

function contentsOf(content: RulesetContent): Record<string, unknown> {
  const combat = content.moves as Record<string, Record<string, unknown>>;
  return combat.combat?.contents as Record<string, unknown>;
}

describe("undoRulesetChange", () => {
  it("undoes an added move through the apply function with undo_of, restoring the ruleset without it", async () => {
    const added: AppliedRulesetChange = {
      id: "change-1",
      change: {
        kind: "move",
        operation: "add",
        targetId: "move:invented/combat/guard",
        parentId: "move_category:invented/combat",
        object: {
          _id: "move:invented/combat/guard",
          type: "move",
          name: "Guard",
        },
      },
      before: null,
      after: {
        _id: "move:invented/combat/guard",
        type: "move",
        name: "Guard",
      },
      undone: false,
      undoOf: null,
      createdAt: "2026-12-15T14:00:00.000Z",
    };

    const result = await undoRulesetChange({
      rulesetId: "ruleset-1",
      content: movesContent(),
      settings: {},
      expectedUpdatedAt: "2026-12-15T14:30:00.000Z",
      recorded: added,
      validate: alwaysValid,
    });

    expect(result.updatedAt).toBe("2026-12-15T15:00:00.000Z");
    expect(result.changeId).toBe("undo-1");
    expect(Object.keys(contentsOf(result.content))).toEqual(["strike"]);
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]?.args).toMatchObject({
      p_undo_of: "change-1",
      p_proposal_message_id: null,
      p_expected_updated_at: "2026-12-15T14:30:00.000Z",
      p_change: {
        kind: "move",
        operation: "remove",
        targetId: "move:invented/combat/guard",
        parentId: "move_category:invented/combat",
      },
      p_before: {
        _id: "move:invented/combat/guard",
        type: "move",
        name: "Guard",
      },
      p_after: null,
    });
  });

  it("undoes a removed move, restoring it beside the entry that stayed", async () => {
    const removed: AppliedRulesetChange = {
      id: "change-1",
      change: {
        kind: "move",
        operation: "remove",
        targetId: "move:invented/combat/guard",
        parentId: "move_category:invented/combat",
        index: 1,
      },
      before: {
        _id: "move:invented/combat/guard",
        type: "move",
        name: "Guard",
      },
      after: null,
      undone: false,
      undoOf: null,
      createdAt: "2026-12-15T14:00:00.000Z",
    };
    const content = movesContent();
    delete contentsOf(content).guard;

    const result = await undoRulesetChange({
      rulesetId: "ruleset-1",
      content,
      settings: {},
      expectedUpdatedAt: "2026-12-15T14:30:00.000Z",
      recorded: removed,
      validate: alwaysValid,
    });

    // Stored content is jsonb, which does not keep JS key order: the
    // restored entries are checked order aside (the live round-trip
    // test checks the order storage keeps).
    expect([...Object.keys(contentsOf(result.content))].sort()).toEqual([
      "guard",
      "strike",
    ]);
    expect(state.calls[0]?.args).toMatchObject({
      p_undo_of: "change-1",
      p_change: {
        kind: "move",
        operation: "add",
        targetId: "move:invented/combat/guard",
        parentId: "move_category:invented/combat",
        index: 1,
        object: {
          _id: "move:invented/combat/guard",
          type: "move",
          name: "Guard",
        },
      },
      p_before: null,
      p_after: {
        _id: "move:invented/combat/guard",
        type: "move",
        name: "Guard",
      },
    });
  });

  it("undoes a setting edit back to the recorded value", async () => {
    const settings: RulesetSettings = { actionTotalCap: 8 };
    const result = await undoRulesetChange({
      rulesetId: "ruleset-1",
      content: movesContent(),
      settings,
      expectedUpdatedAt: "2026-12-15T14:30:00.000Z",
      recorded: {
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
        undoOf: null,
        createdAt: "2026-12-15T14:00:00.000Z",
      },
      validate: alwaysValid,
    });

    expect(result.settings).toEqual({ actionTotalCap: 12 });
    expect(state.calls[0]?.args).toMatchObject({
      p_change: {
        kind: "setting",
        operation: "edit",
        targetId: "actionTotalCap",
        value: 12,
      },
      p_before: 8,
      p_after: 12,
    });
  });

  it("refuses with a message and sends nothing when the object has changed since", async () => {
    const content = movesContent();
    // The recorded add left "Guard"; the ruleset as it stands holds a
    // later edit of it, so undoing the add must not remove that edit.
    (contentsOf(content).guard as Record<string, unknown>).name =
      "Guard (edited)";

    await expect(
      undoRulesetChange({
        rulesetId: "ruleset-1",
        content,
        settings: {},
        expectedUpdatedAt: "2026-12-15T14:30:00.000Z",
        recorded: {
          id: "change-1",
          change: {
            kind: "move",
            operation: "add",
            targetId: "move:invented/combat/guard",
            parentId: "move_category:invented/combat",
            object: {
              _id: "move:invented/combat/guard",
              type: "move",
              name: "Guard",
            },
          },
          before: null,
          after: {
            _id: "move:invented/combat/guard",
            type: "move",
            name: "Guard",
          },
          undone: false,
          undoOf: null,
          createdAt: "2026-12-15T14:00:00.000Z",
        },
        validate: alwaysValid,
      })
    ).rejects.toThrow(/has changed since/);
    expect(state.calls).toEqual([]);
  });
});
