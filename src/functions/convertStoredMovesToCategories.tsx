import { Datasworn } from "@datasworn-community/core";
import {
  MoveType,
  HomebrewMoveDocument,
} from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import { HomebrewMoveCategoryDocument } from "api-calls/homebrew/moves/categories/_homebrewMoveCategory.type";
import { DEFAULT_SOURCE } from "./defaultSource";

// ─── ID builders ─────────────────────────────────────────────────────────────

export function buildMoveCategoryId(
  homebrewId: string,
  categoryId: string,
): string {
  return `move_category:${homebrewId}/${categoryId}`;
}

export function buildMoveId(
  homebrewId: string,
  categoryId: string,
  moveId: string,
): string {
  return `move:${homebrewId}/${categoryId}/${moveId}`;
}

function moveIdPath(moveId: string): string {
  return moveId.startsWith("move:") ? moveId.slice("move:".length) : moveId;
}

/** The condition id for a condition of the move with this full id (#1298). */
export function buildMoveConditionIdForMove(
  moveId: string,
  index: number,
): string {
  return `move.condition:${moveIdPath(moveId)}.${index}`;
}

/** The outcome id for an outcome of the move with this full id (#1298). */
export function buildMoveOutcomeIdForMove(
  moveId: string,
  outcome: "strong_hit" | "weak_hit" | "miss",
): string {
  return `move.outcome:${moveIdPath(moveId)}.${outcome}`;
}

export function buildMoveConditionId(
  homebrewId: string,
  categoryId: string,
  moveId: string,
  index: number,
): string {
  return buildMoveConditionIdForMove(
    buildMoveId(homebrewId, categoryId, moveId),
    index,
  );
}

export function buildMoveOutcomeId(
  homebrewId: string,
  categoryId: string,
  moveId: string,
  outcome: "strong_hit" | "weak_hit" | "miss",
): string {
  return buildMoveOutcomeIdForMove(
    buildMoveId(homebrewId, categoryId, moveId),
    outcome,
  );
}

/** The empty strong-hit, weak-hit and miss outcomes for this move (#1298). */
export function buildDefaultMoveOutcomes(
  moveId: string,
): Datasworn.MoveOutcomes {
  return {
    strong_hit: {
      _id: buildMoveOutcomeIdForMove(moveId, "strong_hit"),
      text: "",
    },
    weak_hit: {
      _id: buildMoveOutcomeIdForMove(moveId, "weak_hit"),
      text: "",
    },
    miss: {
      _id: buildMoveOutcomeIdForMove(moveId, "miss"),
      text: "",
    },
  };
}

/** The picks an action-roll trigger is built from (#1298). */
export interface MoveActionRollTriggerParts {
  stats?: string[];
  conditionMeters?: string[];
  assetControls?: string[];
}

/**
 * The trigger conditions of an action-roll move: one per roll kind,
 * stats, condition meters and asset controls, in that order (#1298).
 * Shared by the stored-move converter and the ruleset hand editor.
 */
export function buildActionRollTriggerConditions(
  moveId: string,
  parts: MoveActionRollTriggerParts,
): Datasworn.TriggerActionRollCondition[] {
  return [
    {
      _id: buildMoveConditionIdForMove(moveId, 0),
      method: "player_choice",
      roll_options: (parts.stats ?? []).map((stat) => ({
        using: "stat" as const,
        stat,
      })),
    },
    {
      _id: buildMoveConditionIdForMove(moveId, 1),
      method: "player_choice",
      roll_options: (parts.conditionMeters ?? []).map(
        (conditionMeter) => ({
          using: "condition_meter" as const,
          condition_meter: conditionMeter,
        }),
      ),
    },
    {
      _id: buildMoveConditionIdForMove(moveId, 2),
      method: "player_choice",
      roll_options: (parts.assetControls ?? []).map((control) => ({
        using: "asset_control" as const,
        control,
        assets: ["*"],
      })),
    },
  ];
}

/** The trigger conditions of a progress-roll move (#1298). */
export function buildProgressRollTriggerConditions(
  moveId: string,
): Datasworn.TriggerProgressRollCondition[] {
  return [
    {
      _id: buildMoveConditionIdForMove(moveId, 0),
      method: "progress_roll",
      roll_options: [
        {
          using: "progress_track" as const,
        },
      ],
    },
  ];
}

/** The trigger conditions of a special-track move (#1298). */
export function buildSpecialTrackTriggerConditions(
  moveId: string,
  specialTracks: string[],
): Datasworn.TriggerSpecialTrackCondition[] {
  return [
    {
      _id: buildMoveConditionIdForMove(moveId, 0),
      method: "all",
      roll_options: specialTracks.map((using) => ({ using })),
    },
  ];
}

// ─── Conversion ───────────────────────────────────────────────────────────────

export function convertStoredMovesToCategories(
  homebrewId: string,
  storedCategories: Record<string, HomebrewMoveCategoryDocument>,
  storedMoves: Record<string, HomebrewMoveDocument>,
): Record<string, Datasworn.MoveCategory> {
  const categories: Record<string, Datasworn.MoveCategory> = {};

  Object.keys(storedCategories)
    .sort((c1, c2) =>
      storedCategories[c1].label.localeCompare(storedCategories[c2].label),
    )
    .forEach((categoryId) => {
      const storedCategory = storedCategories[categoryId];
      categories[categoryId] = {
        _id: buildMoveCategoryId(homebrewId, categoryId),
        type: "move_category",
        name: storedCategory.label,
        _source: DEFAULT_SOURCE,
        description: storedCategory.description,
        enhances: storedCategory.enhancesId
          ? [storedCategory.enhancesId]
          : undefined,
        replaces: storedCategory.replacesId
          ? [storedCategory.replacesId]
          : undefined,
        contents: {},
        collections: {},
      };
    });

  Object.keys(storedMoves)
    .sort((m1, m2) =>
      storedMoves[m1].label.localeCompare(storedMoves[m2].label),
    )
    .forEach((moveId) => {
      const move = storedMoves[moveId];
      const convertedMove = convertStoredMove(homebrewId, moveId, move);
      const moveCategory = categories[move.categoryId];

      if (!moveCategory.contents) {
        moveCategory.contents = { [moveId]: convertedMove };
      } else {
        moveCategory.contents[moveId] = convertedMove;
      }
    });

  return categories;
}

function convertStoredMove(
  homebrewId: string,
  moveId: string,
  move: HomebrewMoveDocument,
): Datasworn.Move {
  const catId = move.categoryId;
  const moveFullId = buildMoveId(homebrewId, catId, moveId);

  if (move.type === MoveType.NoRoll) {
    const m: Datasworn.MoveNoRoll = {
      _id: moveFullId,
      type: "move",
      name: move.label,
      text: move.text,
      replaces: move.replacesId ? [move.replacesId] : undefined,
      roll_type: "no_roll",
      _source: DEFAULT_SOURCE,
      trigger: {
        text: "",
        conditions: [],
      },
      outcomes: null,
      allow_momentum_burn: false,
    };
    return m;
  } else if (move.type === MoveType.ActionRoll) {
    const m: Datasworn.MoveActionRoll = {
      _id: moveFullId,
      type: "move",
      name: move.label,
      text: move.text,
      replaces: move.replacesId ? [move.replacesId] : undefined,
      roll_type: "action_roll",
      _source: DEFAULT_SOURCE,
      trigger: {
        text: "",
        conditions: buildActionRollTriggerConditions(moveFullId, move),
      },
      outcomes: buildDefaultMoveOutcomes(moveFullId),
      allow_momentum_burn: true,
    };
    return m;
  } else if (move.type === MoveType.ProgressRoll) {
    const m: Datasworn.MoveProgressRoll = {
      _id: moveFullId,
      type: "move",
      name: move.label,
      text: move.text,
      replaces: move.replacesId ? [move.replacesId] : undefined,
      roll_type: "progress_roll",
      _source: DEFAULT_SOURCE,
      trigger: {
        text: "",
        conditions: buildProgressRollTriggerConditions(moveFullId),
      },
      tracks: {
        category: move.category,
      },
      outcomes: buildDefaultMoveOutcomes(moveFullId),
      allow_momentum_burn: false,
    };
    return m;
  } else {
    const m: Datasworn.MoveSpecialTrack = {
      _id: moveFullId,
      type: "move",
      name: move.label,
      text: move.text,
      replaces: move.replacesId ? [move.replacesId] : undefined,
      roll_type: "special_track",
      _source: DEFAULT_SOURCE,
      trigger: {
        text: "",
        conditions: buildSpecialTrackTriggerConditions(
          moveFullId,
          move.specialTracks,
        ),
      },
      outcomes: buildDefaultMoveOutcomes(moveFullId),
      allow_momentum_burn: false,
    };
    return m;
  }
}
