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
}
