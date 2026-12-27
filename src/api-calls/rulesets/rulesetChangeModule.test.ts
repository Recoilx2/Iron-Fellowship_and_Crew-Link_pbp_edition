import { beforeEach, describe, expect, it, vi } from "vitest";

import { apply, undo, refusalText, restore } from "api-calls/rulesets/rulesetChangeModule";
import type { UsageLists } from "api-calls/rulesets/getRulesetUsage";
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
const getRulesetUsage = vi.hoisted(() => vi.fn());

vi.mock("api-calls/rulesets/applyRulesetChange", () => ({
  applyRulesetChange,
}));
vi.mock("api-calls/rulesets/undoRulesetChange", () => ({
  undoRulesetChange,
}));
vi.mock("api-calls/rulesets/getRulesetUsage", () => ({ getRulesetUsage }));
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
  getRulesetUsage.mockReset();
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

// Retiring (#740, spec #707): a remove of an asset someone holds keeps
// the asset's definition and records the asset's id in the retired
// assets setting instead, so a card that stores only the id never
// blanks. The usage call (the creator-only database function) and the
// apply call are the boundaries, faked.
describe("removing an asset", () => {
  const HAWK = "asset:invented/companion/hawk";
  const WOLF = "asset:invented/companion/wolf";
  const withAssets: RulesetContent = {
    _id: "invented",
    assets: {
      companion: {
        _id: "asset_collection:invented/companion",
        type: "asset_collection",
        name: "Companion",
        contents: {
          hawk: { _id: HAWK, type: "asset", name: "Hawk" },
          wolf: { _id: WOLF, type: "asset", name: "Wolf" },
        },
      },
    },
  };
  const removeHawk: RulesetChange = {
    kind: "asset",
    operation: "remove",
    targetId: HAWK,
    parentId: "asset_collection:invented/companion",
  };
  const nobody: UsageLists = {
    campaigns: { named: [], others: 0 },
    characters: { named: [], others: 0 },
  };
  const maraHolds: UsageLists = {
    campaigns: { named: [], others: 0 },
    characters: {
      named: [{ id: "character-1", name: "Mara", campaignId: null }],
      others: 0,
    },
  };
  const options = { rulesetId: "ruleset-1", refresh: vi.fn() };

  function usage(asset: UsageLists | null) {
    return { ...nobody, asset };
  }
  function snapshotWith(retired?: unknown) {
    return {
      content: withAssets,
      settings: retired === undefined ? settings : { ...settings, retiredAssets: retired },
      updatedAt: "2026-12-15T12:00:00.000Z",
    };
  }

  it("retires an asset a character holds: its id joins the retired list and its definition stays", async () => {
    getRulesetUsage.mockResolvedValue(usage(maraHolds));
    applyRulesetChange.mockResolvedValue({
      changeId: "change-9",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    const outcome = await apply(snapshotWith(), removeHawk, options);

    expect(getRulesetUsage).toHaveBeenCalledWith({
      rulesetId: "ruleset-1",
      assetId: HAWK,
    });
    expect(applyRulesetChange).toHaveBeenCalledTimes(1);
    expect(applyRulesetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        change: {
          kind: "setting",
          operation: "add",
          targetId: "retiredAssets",
          value: [HAWK],
        },
        before: null,
        after: [HAWK],
        content: withAssets,
        settings: { ...settings, retiredAssets: [HAWK] },
        expectedUpdatedAt: "2026-12-15T12:00:00.000Z",
      })
    );
    expect(outcome).toMatchObject({
      changeId: "change-9",
      snapshot: {
        content: withAssets,
        settings: { actionTotalCap: 12, retiredAssets: [HAWK] },
        updatedAt: "2026-12-15T13:00:00.000Z",
      },
    });
  });

  it("retires an asset only a campaign holds, even one other people's campaigns hold unnamed", async () => {
    getRulesetUsage.mockResolvedValue(
      usage({
        campaigns: { named: [], others: 2 },
        characters: { named: [], others: 0 },
      })
    );
    applyRulesetChange.mockResolvedValue({
      changeId: "change-9",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    await apply(snapshotWith(), removeHawk, options);

    expect(applyRulesetChange.mock.calls[0]?.[0].change).toMatchObject({
      kind: "setting",
      targetId: "retiredAssets",
    });
  });

  it("adds a second retired asset to the stored list by editing it", async () => {
    getRulesetUsage.mockResolvedValue(usage(maraHolds));
    applyRulesetChange.mockResolvedValue({
      changeId: "change-9",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    await apply(snapshotWith([WOLF]), removeHawk, options);

    expect(applyRulesetChange.mock.calls[0]?.[0]).toMatchObject({
      change: {
        kind: "setting",
        operation: "edit",
        targetId: "retiredAssets",
        value: [WOLF, HAWK],
      },
      before: [WOLF],
      after: [WOLF, HAWK],
    });
  });

  it("refuses to retire an asset that is already retired, and records nothing", async () => {
    getRulesetUsage.mockResolvedValue(usage(maraHolds));

    const outcome = await apply(snapshotWith([HAWK]), removeHawk, options);

    expect(outcome).toEqual({ refused: expect.stringContaining("already retired") });
    expect(applyRulesetChange).not.toHaveBeenCalled();
  });

  it("removes an asset nobody holds, as before", async () => {
    getRulesetUsage.mockResolvedValue(usage(nobody));
    applyRulesetChange.mockResolvedValue({
      changeId: "change-3",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    const outcome = await apply(snapshotWith(), removeHawk, options);

    expect(applyRulesetChange).toHaveBeenCalledTimes(1);
    expect(applyRulesetChange.mock.calls[0]?.[0].change).toMatchObject({
      kind: "asset",
      operation: "remove",
      targetId: HAWK,
    });
    expect(JSON.stringify(applyRulesetChange.mock.calls[0]?.[0].content)).not.toContain(
      "Hawk"
    );
    expect(outcome).toMatchObject({ changeId: "change-3" });
  });

  it("drops a removed asset's id from the retired list when nobody holds it any more", async () => {
    getRulesetUsage.mockResolvedValue(usage(nobody));
    applyRulesetChange
      .mockResolvedValueOnce({
        changeId: "change-4",
        updatedAt: "2026-12-15T13:00:00.000Z",
      })
      .mockResolvedValueOnce({
        changeId: "change-5",
        updatedAt: "2026-12-15T14:00:00.000Z",
      });

    const outcome = await apply(snapshotWith([WOLF, HAWK]), removeHawk, options);

    expect(applyRulesetChange).toHaveBeenCalledTimes(2);
    expect(applyRulesetChange.mock.calls[0]?.[0]).toMatchObject({
      change: {
        kind: "setting",
        operation: "edit",
        targetId: "retiredAssets",
        value: [WOLF],
      },
      expectedUpdatedAt: "2026-12-15T12:00:00.000Z",
    });
    // The remove is the change the caller can undo; it runs against the
    // timestamp the list change left.
    expect(applyRulesetChange.mock.calls[1]?.[0]).toMatchObject({
      change: { kind: "asset", operation: "remove", targetId: HAWK },
      settings: { actionTotalCap: 12, retiredAssets: [WOLF] },
      expectedUpdatedAt: "2026-12-15T13:00:00.000Z",
    });
    expect(outcome).toMatchObject({
      changeId: "change-5",
      snapshot: {
        settings: { actionTotalCap: 12, retiredAssets: [WOLF] },
        updatedAt: "2026-12-15T14:00:00.000Z",
      },
    });
  });

  it("refuses a remove of an asset the ruleset lacks before asking who holds it", async () => {
    const outcome = await apply(
      snapshotWith(),
      { ...removeHawk, targetId: "asset:invented/companion/missing" },
      options
    );

    expect(outcome).toEqual({
      refused: expect.stringContaining("asset:invented/companion/missing"),
    });
    expect(getRulesetUsage).not.toHaveBeenCalled();
    expect(applyRulesetChange).not.toHaveBeenCalled();
  });

  it("refuses, and deletes nothing, when the holders cannot be read", async () => {
    getRulesetUsage.mockRejectedValue({
      message: "only the ruleset's creator can see where it is used",
      code: "42501",
    });

    const outcome = await apply(snapshotWith(), removeHawk, options);

    expect(outcome).toEqual({
      refused: "only the ruleset's creator can see where it is used",
    });
    expect(applyRulesetChange).not.toHaveBeenCalled();
  });

  it("does not ask who holds anything for any other change", async () => {
    applyRulesetChange.mockResolvedValue({
      changeId: "change-2",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    await apply(snapshot, addSneak, options);

    expect(getRulesetUsage).not.toHaveBeenCalled();
  });
});

describe("restore", () => {
  const HAWK = "asset:invented/companion/hawk";
  const WOLF = "asset:invented/companion/wolf";
  const options = { rulesetId: "ruleset-1", refresh: vi.fn() };

  it("takes the asset's id off the retired list, leaving the others", async () => {
    applyRulesetChange.mockResolvedValue({
      changeId: "change-6",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    const outcome = await restore(
      { ...snapshot, settings: { retiredAssets: [WOLF, HAWK] } },
      HAWK,
      options
    );

    expect(applyRulesetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        change: {
          kind: "setting",
          operation: "edit",
          targetId: "retiredAssets",
          value: [WOLF],
        },
        before: [WOLF, HAWK],
        after: [WOLF],
      })
    );
    expect(outcome).toMatchObject({
      changeId: "change-6",
      snapshot: { settings: { retiredAssets: [WOLF] } },
    });
  });

  it("leaves an empty list when the last retired asset is restored", async () => {
    applyRulesetChange.mockResolvedValue({
      changeId: "change-6",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    const outcome = await restore(
      { ...snapshot, settings: { retiredAssets: [HAWK] } },
      HAWK,
      options
    );

    expect(outcome).toMatchObject({
      snapshot: { settings: { retiredAssets: [] } },
    });
  });

  it("refuses an asset that is not retired and records nothing", async () => {
    const outcome = await restore(snapshot, HAWK, options);

    expect(outcome).toEqual({ refused: expect.stringContaining("not retired") });
    expect(applyRulesetChange).not.toHaveBeenCalled();
  });

  it("refuses in the database's words when the apply is refused, and refreshes", async () => {
    applyRulesetChange.mockRejectedValue({
      message: "only the ruleset's creator can change it",
      code: "42501",
    });
    const refresh = vi.fn().mockResolvedValue(null);

    const outcome = await restore(
      { ...snapshot, settings: { retiredAssets: [HAWK] } },
      HAWK,
      { rulesetId: "ruleset-1", refresh }
    );

    expect(outcome).toEqual({
      refused: "only the ruleset's creator can change it",
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
