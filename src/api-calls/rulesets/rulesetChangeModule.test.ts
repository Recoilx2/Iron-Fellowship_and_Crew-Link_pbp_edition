import { beforeEach, describe, expect, it, vi } from "vitest";

import { apply, undo, refusalText } from "api-calls/rulesets/rulesetChangeModule";
import type { AppliedRulesetChange } from "api-calls/rulesets/listRulesetChanges";
import type {
  RulesetChange,
  RulesetContent,
  RulesetSettings,
} from "../../../supabase/functions/shared/rulesetChanges";

// Seam under test: the one browser-side ruleset change module (#717).
// The database calls (apply and undo) and the Datasworn validator are
// the boundaries, faked here; each test names the snapshot and the
// change, and asserts the outcome every caller acts on: the new
// snapshot with the recorded change's id, or the refusal's words.

const applyRulesetChange = vi.hoisted(() => vi.fn());
const undoRulesetChange = vi.hoisted(() => vi.fn());
const dataswornPackageProblem = vi.hoisted(() => vi.fn());

vi.mock("api-calls/rulesets/applyRulesetChange", () => ({
  applyRulesetChange,
}));
vi.mock("api-calls/rulesets/undoRulesetChange", () => ({
  undoRulesetChange,
}));
vi.mock("data/mountedRulesets", () => ({ dataswornPackageProblem }));

const content: RulesetContent = {
  _id: "invented",
  moves: {
    combat: {
      _id: "move_category:invented/combat",
      type: "move_category",
      name: "Combat",
      contents: {},
      collections: {},
    },
  },
};
const settings: RulesetSettings = { actionTotalCap: 12 };
const snapshot = {
  content,
  settings,
  updatedAt: "2026-12-15T12:00:00.000Z",
};

const addSneak: RulesetChange = {
  kind: "move",
  operation: "add",
  targetId: "sneak",
  parentId: "move_category:invented/combat",
  object: { _id: "sneak", type: "move", name: "Sneak" },
};

beforeEach(() => {
  applyRulesetChange.mockReset();
  undoRulesetChange.mockReset();
  dataswornPackageProblem.mockReset();
  dataswornPackageProblem.mockReturnValue("");
});

describe("apply", () => {
  it("returns the new snapshot and the recorded change's id", async () => {
    applyRulesetChange.mockResolvedValue({
      changeId: "change-1",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });
    const refresh = vi.fn();

    const outcome = await apply(snapshot, addSneak, {
      rulesetId: "ruleset-1",
      proposalMessageId: "message-1",
      refresh,
    });

    expect(outcome).toMatchObject({
      changeId: "change-1",
      snapshot: { updatedAt: "2026-12-15T13:00:00.000Z" },
    });
    const applied = (outcome as { snapshot: { content: RulesetContent } })
      .snapshot.content;
    expect(JSON.stringify(applied)).toContain("Sneak");
    expect(applyRulesetChange).toHaveBeenCalledTimes(1);
    expect(applyRulesetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        rulesetId: "ruleset-1",
        change: addSneak,
        before: null,
        after: addSneak.object,
        expectedUpdatedAt: "2026-12-15T12:00:00.000Z",
        proposalMessageId: "message-1",
      })
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("applies without a proposal message, as the hand editors will", async () => {
    applyRulesetChange.mockResolvedValue({
      changeId: "change-2",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    const outcome = await apply(snapshot, addSneak, {
      rulesetId: "ruleset-1",
      refresh: vi.fn(),
    });

    expect(outcome).toMatchObject({ changeId: "change-2" });
    expect(
      applyRulesetChange.mock.calls[0]?.[0].proposalMessageId
    ).toBeUndefined();
  });

  it("refuses in the validator's words and makes no database call", async () => {
    dataswornPackageProblem.mockReturnValue("moves.combat: not valid");
    const refresh = vi.fn();

    const outcome = await apply(snapshot, addSneak, {
      rulesetId: "ruleset-1",
      refresh,
    });

    expect(outcome).toEqual({ refused: "moves.combat: not valid" });
    expect(applyRulesetChange).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refuses in the change functions' words and makes no database call", async () => {
    const outcome = await apply(
      snapshot,
      { ...addSneak, parentId: "move_category:invented/missing" },
      { rulesetId: "ruleset-1", refresh: vi.fn() }
    );

    expect(outcome).toEqual({
      refused: expect.stringContaining("move_category:invented/missing"),
    });
    expect(applyRulesetChange).not.toHaveBeenCalled();
  });

  it("refuses a stale snapshot in the database's words and calls the refresh callback", async () => {
    applyRulesetChange.mockRejectedValue({
      message: "the ruleset changed; try again",
      code: "P0001",
    });
    const refresh = vi.fn().mockResolvedValue(null);

    const outcome = await apply(snapshot, addSneak, {
      rulesetId: "ruleset-1",
      refresh,
    });

    expect(outcome).toEqual({ refused: "the ruleset changed; try again" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("still refuses when the refresh itself fails", async () => {
    applyRulesetChange.mockRejectedValue({
      message: "the ruleset changed; try again",
      code: "P0001",
    });
    const refresh = vi.fn().mockRejectedValue(new Error("offline"));

    const outcome = await apply(snapshot, addSneak, {
      rulesetId: "ruleset-1",
      refresh,
    });

    expect(outcome).toEqual({ refused: "the ruleset changed; try again" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows any other failure as the fixed text with a reference", async () => {
    applyRulesetChange.mockRejectedValue(new Error("connection reset"));

    const outcome = await apply(snapshot, addSneak, {
      rulesetId: "ruleset-1",
      refresh: vi.fn(),
    });

    expect((outcome as { refused: string }).refused).toMatch(
      /The builder request failed\. \(ref: [A-Z0-9]{6}\)/
    );
    expect((outcome as { refused: string }).refused).not.toContain(
      "connection reset"
    );
  });
});

describe("undo", () => {
  const recorded: AppliedRulesetChange = {
    id: "change-1",
    change: addSneak,
    before: null,
    after: addSneak.object,
    undone: false,
    undoOf: null,
    createdAt: "2026-12-15T12:30:00.000Z",
  };

  it("returns the snapshot the undo leaves and the inverse change's id", async () => {
    const undoneContent: RulesetContent = { _id: "invented", moves: {} };
    undoRulesetChange.mockResolvedValue({
      content: undoneContent,
      settings,
      updatedAt: "2026-12-15T15:00:00.000Z",
      changeId: "undo-1",
    });

    const outcome = await undo(snapshot, recorded, {
      rulesetId: "ruleset-1",
      refresh: vi.fn(),
    });

    expect(outcome).toEqual({
      snapshot: {
        content: undoneContent,
        settings,
        updatedAt: "2026-12-15T15:00:00.000Z",
      },
      changeId: "undo-1",
    });
    expect(undoRulesetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        rulesetId: "ruleset-1",
        content,
        settings,
        expectedUpdatedAt: "2026-12-15T12:00:00.000Z",
        recorded,
        validate: expect.any(Function),
      })
    );
  });

  it("checks the undone content with the Datasworn validator", async () => {
    undoRulesetChange.mockResolvedValue({
      content,
      settings,
      updatedAt: "2026-12-15T15:00:00.000Z",
      changeId: "undo-1",
    });
    await undo(snapshot, recorded, {
      rulesetId: "ruleset-1",
      refresh: vi.fn(),
    });
    const validate = undoRulesetChange.mock.calls[0]?.[0].validate as (
      changed: RulesetContent
    ) => string;

    expect(validate(content)).toBe("");
    expect(dataswornPackageProblem).toHaveBeenCalledWith(content);
  });

  it("refuses a stale snapshot in the database's words and calls the refresh callback", async () => {
    undoRulesetChange.mockRejectedValue({
      message: "the ruleset changed; try again",
      code: "P0001",
    });
    const refresh = vi.fn().mockResolvedValue(null);

    const outcome = await undo(snapshot, recorded, {
      rulesetId: "ruleset-1",
      refresh,
    });

    expect(outcome).toEqual({ refused: "the ruleset changed; try again" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the change functions' undo refusal out of the words shown", async () => {
    undoRulesetChange.mockRejectedValue(
      new Error("move sneak has changed since this change was applied")
    );

    const outcome = await undo(snapshot, recorded, {
      rulesetId: "ruleset-1",
      refresh: vi.fn(),
    });

    expect((outcome as { refused: string }).refused).toMatch(
      /The builder request failed\. \(ref: [A-Z0-9]{6}\)/
    );
  });
});

describe("refusalText", () => {
  it("keeps a database refusal's own message", () => {
    expect(
      refusalText({ message: "the ruleset changed; try again", code: "P0001" })
    ).toBe("the ruleset changed; try again");
  });

  it("does not show a network failure's own wording", () => {
    expect(refusalText({ message: "Failed to fetch", code: "" })).toMatch(
      /\(ref: [A-Z0-9]{6}\)/
    );
  });
});
