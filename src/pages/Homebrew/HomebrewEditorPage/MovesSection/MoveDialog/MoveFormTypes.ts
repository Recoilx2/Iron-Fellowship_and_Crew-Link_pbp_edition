import { Datasworn } from "@datasworn-community/core";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";

/**
 * The fields the move form shows, independent of where the move is stored.
 * `undefined` as the draft means "add a new move".
 */
export interface MoveFormDraft {
  label: string;
  text: string;
  replacesId?: string;
  type: MoveType;
  stats?: string[];
  conditionMeters?: string[];
  assetControls?: string[];
  progressRollCategory?: string;
  specialTracks?: string[];
  /**
   * The move category the creator picked, when adding a move to a ruleset
   * whose categories the form was given. Undefined for an edit (the move
   * stays in its category) and for hosts that store moves elsewhere.
   */
  moveCategoryId?: string;
}

/**
 * The choices the form's pickers offer, independent of where they come from.
 * Each is an empty list where the host has none.
 */
export interface MoveFormChoices {
  stats: Datasworn.Rules["stats"];
  conditionMeters: Datasworn.Rules["condition_meters"];
  specialTracks: Datasworn.Rules["special_tracks"];
  progressTrackCategories: string[];
  /** Moves the "replaces" picker offers, keyed by move id. */
  moves: Record<string, Datasworn.Move>;
  /**
   * The asset control keys the asset-control picker offers, when the host
   * gives them. Absent hides the picker (the homebrew editor, whose form
   * never showed one; a saved draft's controls still round-trip).
   */
  assetControls?: string[];
  /**
   * The move categories a new move may join, when the host gives them
   * (a ruleset's own categories). The form shows its category picker only
   * when adding and only when these are given.
   */
  moveCategories?: { id: string; label: string }[];
}
