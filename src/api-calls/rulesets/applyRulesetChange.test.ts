import { beforeEach, describe, expect, it, vi } from "vitest";

import { applyRulesetChange } from "api-calls/rulesets/applyRulesetChange";
import { getSupabaseClient } from "config/supabase.config";
import type { RulesetChange } from "../../../supabase/functions/shared/rulesetChanges";

vi.mock("config/supabase.config");

// Seam under test: the applyRulesetChange API function's public result
// (#320). The supabase client is the boundary; each test names the RPC
// response the database would give and asserts the outcome the card
// acts on (the recorded change's id and the ruleset's new updated_at),
// plus the arguments the database function was called with: the new
// content and settings, the change with its before and after, the
// updated_at the change was computed from, and the optional undo and
// proposal message ids.

const change: RulesetChange = {
  kind: "move",
  operation: "add",
  targetId: "move_1",
  parentId: "moves_1",
  object: { _id: "move_1", name: "New Move" },
};

interface RpcResponse {
  data: Array<{ change_id: unknown; ruleset_updated_at: unknown }> | null;
  error: { message: string } | null;
}

const state = {
  response: {
    data: [
      {
        change_id: "change-1",
        ruleset_updated_at: "2026-12-15T14:00:00.000Z",
      },
    ],
    error: null,
  } as RpcResponse,
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.response = {
    data: [
      {
        change_id: "change-1",
        ruleset_updated_at: "2026-12-15T14:00:00.000Z",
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

describe("applyRulesetChange", () => {
  it("calls apply_ruleset_change with the new content, settings, change, before, after and expected updated_at, and returns the recorded change id and new updated_at", async () => {
    await expect(
      applyRulesetChange({
        rulesetId: "ruleset-1",
        content: { _id: "mine", moves: { move_1: { _id: "move_1" } } },
        settings: { actionTotalCap: 12 },
        change,
        before: null,
        after: { _id: "move_1", name: "New Move" },
        expectedUpdatedAt: "2026-12-15T13:00:00.000Z",
        proposalMessageId: "message-1",
      })
    ).resolves.toEqual({
      changeId: "change-1",
      updatedAt: "2026-12-15T14:00:00.000Z",
    });

    expect(state.calls).toEqual([
      {
        name: "apply_ruleset_change",
        args: {
          p_ruleset_id: "ruleset-1",
          p_content: { _id: "mine", moves: { move_1: { _id: "move_1" } } },
          p_settings: { actionTotalCap: 12 },
          p_change: change,
          p_before: null,
          p_after: { _id: "move_1", name: "New Move" },
          p_expected_updated_at: "2026-12-15T13:00:00.000Z",
          p_undo_of: null,
          p_proposal_message_id: "message-1",
        },
      },
    ]);
  });

  it("passes an undo_of change id through, with no proposal message", async () => {
    await applyRulesetChange({
      rulesetId: "ruleset-1",
      content: { _id: "mine", moves: {} },
      settings: {},
      change: { kind: "move", operation: "remove", targetId: "move_1" },
      before: { _id: "move_1", name: "New Move" },
      after: null,
      expectedUpdatedAt: "2026-12-15T14:00:00.000Z",
      undoOf: "change-1",
    });

    expect(state.calls[0]?.args).toMatchObject({
      p_undo_of: "change-1",
      p_proposal_message_id: null,
      p_before: { _id: "move_1", name: "New Move" },
      p_after: null,
    });
  });

  it("fails with the database error when the function refuses, so the caller sees the refusal message", async () => {
    const failure = { message: "the ruleset changed; try again" };
    state.response = { data: null, error: failure };

    await expect(
      applyRulesetChange({
        rulesetId: "ruleset-1",
        content: { _id: "mine" },
        settings: {},
        change,
        before: null,
        after: null,
        expectedUpdatedAt: "2026-12-15T13:00:00.000Z",
      })
    ).rejects.toBe(failure);
  });

  it("fails when the function returns no recorded change", async () => {
    state.response = { data: [], error: null };

    await expect(
      applyRulesetChange({
        rulesetId: "ruleset-1",
        content: { _id: "mine" },
        settings: {},
        change,
        before: null,
        after: null,
        expectedUpdatedAt: "2026-12-15T13:00:00.000Z",
      })
    ).rejects.toThrow(/no recorded change/i);
  });
});
