import { describe, expect, it, vi } from "vitest";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import type {
  HomebrewMoveActionRoll,
  HomebrewMoveNoRoll,
  HomebrewMoveProgressRoll,
  HomebrewMoveSpecialTrackRoll,
} from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import {
  buildHomebrewMoveChoices,
  draftToHomebrewMove,
  homebrewMoveToDraft,
  makeHomebrewMoveSaveCallback,
} from "../homebrewMoveAdapter";
import type { MoveFormDraft } from "../MoveFormTypes";

const HOMEBREW_ID = "collection-1";
const CATEGORY_ID = "category-1";

describe("homebrewMoveToDraft", () => {
  it("converts a no-roll move to a draft", () => {
    const move: HomebrewMoveNoRoll = {
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Ask the Oracle",
      text: "Ask a question.",
      replacesId: null,
      type: MoveType.NoRoll,
    };
    const draft = homebrewMoveToDraft(move);
    expect(draft).toEqual({
      label: "Ask the Oracle",
      text: "Ask a question.",
      replacesId: undefined,
      type: MoveType.NoRoll,
      stats: undefined,
      conditionMeters: undefined,
      assetControls: undefined,
      progressRollCategory: undefined,
      specialTracks: undefined,
    });
  });

  it("converts an action-roll move to a draft", () => {
    const move: HomebrewMoveActionRoll = {
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Strike",
      text: "Deal your edge.",
      replacesId: "move:classic/strike",
      type: MoveType.ActionRoll,
      stats: ["edge", "iron"],
      conditionMeters: ["health"],
      assetControls: ["control-1"],
    };
    const draft = homebrewMoveToDraft(move);
    expect(draft).toEqual({
      label: "Strike",
      text: "Deal your edge.",
      replacesId: "move:classic/strike",
      type: MoveType.ActionRoll,
      stats: ["edge", "iron"],
      conditionMeters: ["health"],
      assetControls: ["control-1"],
      progressRollCategory: undefined,
      specialTracks: undefined,
    });
  });

  it("converts a progress-roll move to a draft", () => {
    const move: HomebrewMoveProgressRoll = {
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Finish the Vow",
      text: "Mark progress.",
      replacesId: null,
      type: MoveType.ProgressRoll,
      category: "Vow",
    };
    const draft = homebrewMoveToDraft(move);
    expect(draft).toEqual({
      label: "Finish the Vow",
      text: "Mark progress.",
      replacesId: undefined,
      type: MoveType.ProgressRoll,
      stats: undefined,
      conditionMeters: undefined,
      assetControls: undefined,
      progressRollCategory: "Vow",
      specialTracks: undefined,
    });
  });

  it("converts a special-track move to a draft", () => {
    const move: HomebrewMoveSpecialTrackRoll = {
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Face Danger",
      text: "Roll +edge.",
      replacesId: null,
      type: MoveType.SpecialTrack,
      specialTracks: ["health", "supply"],
    };
    const draft = homebrewMoveToDraft(move);
    expect(draft).toEqual({
      label: "Face Danger",
      text: "Roll +edge.",
      replacesId: undefined,
      type: MoveType.SpecialTrack,
      stats: undefined,
      conditionMeters: undefined,
      assetControls: undefined,
      progressRollCategory: undefined,
      specialTracks: ["health", "supply"],
    });
  });
});

describe("draftToHomebrewMove", () => {
  it("round-trips a no-roll move to the same record", () => {
    const draft: MoveFormDraft = {
      label: "Ask the Oracle",
      text: "Ask a question.",
      type: MoveType.NoRoll,
    };
    const move = draftToHomebrewMove(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(move).toEqual({
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Ask the Oracle",
      text: "Ask a question.",
      replacesId: null,
      type: MoveType.NoRoll,
    });
  });

  it("round-trips an action-roll move to the same record", () => {
    const draft: MoveFormDraft = {
      label: "Strike",
      text: "Deal your edge.",
      replacesId: "move:classic/strike",
      type: MoveType.ActionRoll,
      stats: ["edge", "iron"],
      conditionMeters: ["health"],
      assetControls: ["control-1"],
    };
    const move = draftToHomebrewMove(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(move).toEqual({
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Strike",
      text: "Deal your edge.",
      replacesId: "move:classic/strike",
      type: MoveType.ActionRoll,
      stats: ["edge", "iron"],
      conditionMeters: ["health"],
      assetControls: ["control-1"],
    });
  });

  it("round-trips a progress-roll move to the same record", () => {
    const draft: MoveFormDraft = {
      label: "Finish the Vow",
      text: "Mark progress.",
      type: MoveType.ProgressRoll,
      progressRollCategory: "Vow",
    };
    const move = draftToHomebrewMove(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(move).toEqual({
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Finish the Vow",
      text: "Mark progress.",
      replacesId: null,
      type: MoveType.ProgressRoll,
      category: "Vow",
    });
  });

  it("round-trips a special-track move to the same record", () => {
    const draft: MoveFormDraft = {
      label: "Face Danger",
      text: "Roll +edge.",
      type: MoveType.SpecialTrack,
      specialTracks: ["health", "supply"],
    };
    const move = draftToHomebrewMove(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(move).toEqual({
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Face Danger",
      text: "Roll +edge.",
      replacesId: null,
      type: MoveType.SpecialTrack,
      specialTracks: ["health", "supply"],
    });
  });

  it("defaults empty arrays for action-roll fields when absent", () => {
    const draft: MoveFormDraft = {
      label: "Strike",
      text: "Deal your edge.",
      type: MoveType.ActionRoll,
    };
    const move = draftToHomebrewMove(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(move).toMatchObject({
      type: MoveType.ActionRoll,
      stats: [],
      conditionMeters: [],
      assetControls: [],
    });
  });

  it("throws when a progress-roll draft has no category", () => {
    const draft: MoveFormDraft = {
      label: "Finish the Vow",
      text: "Mark progress.",
      type: MoveType.ProgressRoll,
    };
    expect(() => draftToHomebrewMove(draft, HOMEBREW_ID, CATEGORY_ID)).toThrow(
      "Move had no progress category associated.",
    );
  });
});

describe("makeHomebrewMoveSaveCallback", () => {
  it("calls createMove with the same record as today's form for a new move", async () => {
    const createMove = vi.fn(async () => {});
    const updateMove = vi.fn(async () => {});
    const save = makeHomebrewMoveSaveCallback({
      createMove,
      updateMove,
      homebrewId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
    });
    const draft: MoveFormDraft = {
      label: "Strike",
      text: "Deal your edge.",
      type: MoveType.ActionRoll,
      stats: ["edge"],
      conditionMeters: [],
      assetControls: [],
    };
    await save(draft);
    expect(createMove).toHaveBeenCalledWith({
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Strike",
      text: "Deal your edge.",
      replacesId: null,
      type: MoveType.ActionRoll,
      stats: ["edge"],
      conditionMeters: [],
      assetControls: [],
    });
    expect(updateMove).not.toHaveBeenCalled();
  });

  it("calls updateMove with the same record as today's form for an existing move", async () => {
    const createMove = vi.fn(async () => {});
    const updateMove = vi.fn(async () => {});
    const save = makeHomebrewMoveSaveCallback({
      createMove,
      updateMove,
      homebrewId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      existingMoveId: "move-1",
    });
    const draft: MoveFormDraft = {
      label: "Strike",
      text: "Deal your edge.",
      type: MoveType.NoRoll,
    };
    await save(draft);
    expect(updateMove).toHaveBeenCalledWith("move-1", {
      collectionId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      label: "Strike",
      text: "Deal your edge.",
      replacesId: null,
      type: MoveType.NoRoll,
    });
    expect(createMove).not.toHaveBeenCalled();
  });

  it("propagates a rejection from the store action", async () => {
    const createMove = vi.fn(async () => {
      throw new Error("Permission denied");
    });
    const updateMove = vi.fn(async () => {});
    const save = makeHomebrewMoveSaveCallback({
      createMove,
      updateMove,
      homebrewId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
    });
    await expect(
      save({ label: "X", text: "Y", type: MoveType.NoRoll }),
    ).rejects.toThrow("Permission denied");
  });
});

describe("buildHomebrewMoveChoices", () => {
  it("builds choices from the rules and the expansion's moves", () => {
    const rules = {
      stats: { edge: { label: "Edge" } },
      conditionMeters: { health: { label: "Health" } },
      specialTracks: { supply: { label: "Supply" } },
      progressTracks: ["Vow", "Journey"],
      moveMaps: {
        moveMap: {},
        nonReplacedMoveMap: {
          "move:classic/strike": { name: "Strike", _id: "move:classic/strike" },
        },
        moveCategoryMap: {},
        nonReplacedMoveCategoryMap: {},
      },
    };
    const choices = buildHomebrewMoveChoices(rules as never, {});
    expect(choices.stats).toEqual({ edge: { label: "Edge" } });
    expect(choices.conditionMeters).toEqual({ health: { label: "Health" } });
    expect(choices.specialTracks).toEqual({ supply: { label: "Supply" } });
    expect(choices.progressTrackCategories).toEqual(["Vow", "Journey"]);
    expect(choices.moves).toEqual({
      "move:classic/strike": { name: "Strike", _id: "move:classic/strike" },
    });
  });

  it("offers empty lists where the host has none", () => {
    const rules = {
      stats: {},
      conditionMeters: {},
      specialTracks: {},
      progressTracks: [],
      moveMaps: {
        moveMap: {},
        nonReplacedMoveMap: {},
        moveCategoryMap: {},
        nonReplacedMoveCategoryMap: {},
      },
    };
    const choices = buildHomebrewMoveChoices(rules as never, {});
    expect(choices.stats).toEqual({});
    expect(choices.conditionMeters).toEqual({});
    expect(choices.specialTracks).toEqual({});
    expect(choices.progressTrackCategories).toEqual([]);
    expect(choices.moves).toEqual({});
  });
});
