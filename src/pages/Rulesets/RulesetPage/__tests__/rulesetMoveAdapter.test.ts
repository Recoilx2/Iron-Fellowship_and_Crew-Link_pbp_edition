import { describe, expect, it, vi } from "vitest";
import { classic } from "@datasworn-community/ironsworn-classic";
import { starforged } from "@datasworn-community/starforged";
import { sundered_isles } from "@datasworn-community/sundered-isles";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import { dataswornPackageProblem } from "data/mountedRulesets";
import {
  applyChange,
  type RulesetContent,
} from "../../../../../supabase/functions/shared/rulesetChanges";
import {
  buildRulesetMoveChoices,
  makeRulesetMoveSaveCallback,
  rulesetMoveAddChange,
  rulesetMoveEditChange,
  rulesetMoveToDraft,
} from "../rulesetMoveAdapter";
import type { MoveFormDraft } from "pages/Homebrew/HomebrewEditorPage/MovesSection/MoveDialog/MoveFormTypes";
import { convertStoredMovesToCategories } from "functions/convertStoredMovesToCategories";
import type { HomebrewMoveDocument } from "api-calls/homebrew/moves/moves/_homebrewMove.type";

// Seam under test (#737): the ruleset move adapter turns a stored Datasworn
// move into the storage-free move form's draft and back through a ruleset
// change, keeping every field the form doesn't show. Packages are the real
// shipped ones: Ironsworn, Starforged, and Starforged with Sundered Isles
// merged in as a copy of Starforged holding it would stand.

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Every move in a package's moves section, nested categories included. */
function allMoves(content: RulesetContent): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visitCategory = (node: unknown) => {
    const category = asRecord(node);
    if (!category) return;
    const contents = asRecord(category.contents);
    for (const move of Object.values(contents ?? {})) {
      const record = asRecord(move);
      if (record) found.push(record);
    }
    const collections = asRecord(category.collections);
    for (const child of Object.values(collections ?? {})) {
      visitCategory(child);
    }
  };
  const moves = asRecord(content.moves);
  for (const node of Object.values(moves ?? {})) {
    visitCategory(node);
  }
  return found;
}

/** Starforged with Sundered Isles' move categories merged over it. */
function starforgedWithSundered(): RulesetContent {
  const merged = clone(starforged) as unknown as RulesetContent;
  const extra = clone(sundered_isles) as unknown as RulesetContent;
  const moves = asRecord(merged.moves) ?? {};
  const extraMoves = asRecord(extra.moves) ?? {};
  merged.moves = { ...extraMoves, ...moves };
  return merged;
}

const packages: { name: string; content: () => RulesetContent }[] = [
  { name: "Ironsworn", content: () => clone(classic) as unknown as RulesetContent },
  {
    name: "Starforged",
    content: () => clone(starforged) as unknown as RulesetContent,
  },
  { name: "Starforged with Sundered Isles", content: starforgedWithSundered },
];

describe("ruleset move round trips", () => {
  for (const { name, content } of packages) {
    it(`${name}: saving every move's draft unchanged gives the same move back`, () => {
      const data = content();
      const moves = allMoves(data);
      expect(moves.length).toBeGreaterThan(20);
      const rollTypes = new Set(moves.map((move) => move.roll_type));
      expect(rollTypes.has("action_roll")).toBe(true);

      for (const move of moves) {
        const draft = rulesetMoveToDraft(move as never);
        const built = rulesetMoveEditChange(
          data,
          String(move._id),
          draft,
        );
        if ("refused" in built) {
          throw new Error(
            `${name}: ${String(move._id)} refused: ${built.refused}`,
          );
        }
        expect(built.change.object).toEqual(move);
      }
    });
  }

  it("edits the shown fields and keeps the unshown ones", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const faceDanger = allMoves(data).find(
      (move) => move._id === "move:classic/adventure/face_danger",
    );
    if (!faceDanger) throw new Error("Face Danger not found in Ironsworn");
    const draft: MoveFormDraft = {
      ...rulesetMoveToDraft(faceDanger as never),
      text: "When you attempt something risky, roll.",
    };
    const built = rulesetMoveEditChange(
      data,
      "move:classic/adventure/face_danger",
      draft,
    );
    if ("refused" in built) throw new Error(built.refused);
    const object = built.change.object ?? {};
    expect(object.text).toBe("When you attempt something risky, roll.");
    // The trigger's per-condition texts and the outcomes are fields the
    // form doesn't show: they stand exactly as stored.
    expect(object.trigger).toEqual(faceDanger.trigger);
    expect(object.outcomes).toEqual(faceDanger.outcomes);
    expect(object._source).toEqual(faceDanger._source);
    expect(object._id).toBe(faceDanger._id);
  });
});

describe("adding a move by hand", () => {
  it("builds a complete move in the category's namespace that passes the Datasworn validator", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetMoveAddChange(data, {
      label: "Read the Tides",
      text: "When you read the tides, roll +wits.",
      type: MoveType.ActionRoll,
      stats: ["wits"],
      moveCategoryId: "move_category:classic/adventure",
    });
    if ("refused" in built) throw new Error(built.refused);
    expect(built.change.targetId).toBe(
      "move:classic/adventure/read_the_tides",
    );
    expect(built.change.parentId).toBe("move_category:classic/adventure");

    const applied = applyChange(
      { content: data, settings: {} },
      built.change,
      (changed) => dataswornPackageProblem(changed),
    );
    if ("refused" in applied) throw new Error(applied.refused);
    const added = allMoves(applied.content).find(
      (move) => move._id === "move:classic/adventure/read_the_tides",
    );
    expect(added).toBeTruthy();
    expect(added?.name).toBe("Read the Tides");
  });

  it("makes the id unique within the category when the label is taken", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const draft: MoveFormDraft = {
      label: "Face Danger",
      text: "Again.",
      type: MoveType.NoRoll,
      moveCategoryId: "move_category:classic/adventure",
    };
    const first = rulesetMoveAddChange(data, draft);
    if ("refused" in first) throw new Error(first.refused);
    expect(first.change.targetId).toBe(
      "move:classic/adventure/face_danger_2",
    );
  });

  it("refuses an add with no category picked", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetMoveAddChange(data, {
      label: "Read the Tides",
      text: "Roll.",
      type: MoveType.NoRoll,
    });
    expect(built).toEqual({ refused: expect.stringContaining("category") });
  });
});

describe("a hand-made move matches the stored-move converter (#1298)", () => {
  const storedBase = {
    collectionId: "hb_collection",
    categoryId: "combat",
    label: "Strike",
    text: "Roll +iron.",
  };
  const cases: { name: string; stored: HomebrewMoveDocument; draft: MoveFormDraft }[] = [
    {
      name: "no roll",
      stored: { ...storedBase, type: MoveType.NoRoll },
      draft: { label: "Strike", text: "Roll +iron.", type: MoveType.NoRoll },
    },
    {
      name: "action roll",
      stored: {
        ...storedBase,
        type: MoveType.ActionRoll,
        stats: ["iron", "edge"],
        conditionMeters: ["health"],
        assetControls: ["integrity"],
      },
      draft: {
        label: "Strike",
        text: "Roll +iron.",
        type: MoveType.ActionRoll,
        stats: ["iron", "edge"],
        conditionMeters: ["health"],
        assetControls: ["integrity"],
      },
    },
    {
      name: "progress roll",
      stored: { ...storedBase, type: MoveType.ProgressRoll, category: "Combat" },
      draft: {
        label: "Strike",
        text: "Roll +iron.",
        type: MoveType.ProgressRoll,
        progressRollCategory: "Combat",
      },
    },
    {
      name: "special track",
      stored: {
        ...storedBase,
        type: MoveType.SpecialTrack,
        specialTracks: ["bonds_legacy", "quests_legacy"],
      },
      draft: {
        label: "Strike",
        text: "Roll +iron.",
        type: MoveType.SpecialTrack,
        specialTracks: ["bonds_legacy", "quests_legacy"],
      },
    },
  ];

  for (const { name, stored, draft } of cases) {
    it(`builds the same record for a ${name} move`, () => {
      const converted = convertStoredMovesToCategories(
        "hb",
        { combat: { collectionId: "hb_collection", label: "Combat" } },
        { strike: stored },
      );
      const content = {
        moves: {
          combat: {
            _id: "move_category:hb/combat",
            type: "move_category",
            name: "Combat",
            contents: {},
            collections: {},
          },
        },
      } as unknown as RulesetContent;
      const built = rulesetMoveAddChange(content, {
        ...draft,
        moveCategoryId: "move_category:hb/combat",
      });
      if ("refused" in built) throw new Error(built.refused);
      expect(built.change.object).toEqual(converted.combat.contents!["strike"]);
    });
  }
});

describe("choices from the ruleset", () => {
  it("builds stats, meters, special tracks, progress categories, asset controls and move categories from the package, with no replaceable moves", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const choices = buildRulesetMoveChoices(data);
    expect(Object.keys(choices.stats)).toContain("wits");
    expect(Object.keys(choices.conditionMeters)).toContain("health");
    expect(choices.moves).toEqual({});
    expect(choices.progressTrackCategories).toContain("Vow");
    // Ironclad's "equipped" control, from the package's assets.
    expect(choices.assetControls).toContain("equipped");
    expect(
      choices.moveCategories?.some(
        (category) => category.id === "move_category:classic/adventure",
      ),
    ).toBe(true);
  });
});

describe("the save callback", () => {
  it("returns the validator's words and makes no apply call when the validator rejects", async () => {
    const data = clone(classic) as unknown as RulesetContent;
    const applyChangeFn = vi.fn(async () => {
      throw new Error("apply must not be called");
    });
    const save = makeRulesetMoveSaveCallback({
      snapshot: { content: data, settings: {}, updatedAt: "2026-01-01" },
      rulesetId: "ruleset-1",
      refresh: async () => {},
      existingMoveId: "move:classic/adventure/face_danger",
      applyChangeFn: applyChangeFn as never,
      validate: () => "name is shorter than the minimum length 1",
    });
    await expect(
      save({
        label: "Face Danger",
        text: "Edited.",
        type: MoveType.ActionRoll,
        stats: ["edge"],
      }),
    ).rejects.toThrow("name is shorter than the minimum length 1");
    expect(applyChangeFn).not.toHaveBeenCalled();
  });

  it("hands the applied snapshot to onApplied after a successful apply", async () => {
    const data = clone(classic) as unknown as RulesetContent;
    const nextSnapshot = {
      content: data,
      settings: {},
      updatedAt: "2026-01-02",
    };
    const applyChangeFn = vi.fn(async () => ({
      snapshot: nextSnapshot,
      changeId: "change-1",
    }));
    const onApplied = vi.fn();
    const save = makeRulesetMoveSaveCallback({
      snapshot: { content: data, settings: {}, updatedAt: "2026-01-01" },
      rulesetId: "ruleset-1",
      refresh: async () => {},
      applyChangeFn: applyChangeFn as never,
      onApplied,
    });
    await save({
      label: "Read the Tides",
      text: "Roll +wits.",
      type: MoveType.ActionRoll,
      stats: ["wits"],
      moveCategoryId: "move_category:classic/adventure",
    });
    expect(applyChangeFn).toHaveBeenCalledTimes(1);
    expect(onApplied).toHaveBeenCalledWith(nextSnapshot);
  });
});
