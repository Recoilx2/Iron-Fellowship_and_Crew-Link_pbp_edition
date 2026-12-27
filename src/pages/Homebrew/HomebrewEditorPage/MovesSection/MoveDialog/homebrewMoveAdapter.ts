import { Datasworn } from "@datasworn-community/core";
import { DocumentUpdate } from "api-calls/helpers.type";
import {
  GenericHomebrewMove,
  HomebrewMoveDocument,
  MoveType,
} from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import type { MoveFormChoices, MoveFormDraft } from "./MoveFormTypes";

/** The slice of the rules store the choices are built from. */
export interface HomebrewMoveChoicesSource {
  stats: Datasworn.Rules["stats"];
  conditionMeters: Datasworn.Rules["condition_meters"];
  specialTracks: Datasworn.Rules["special_tracks"];
  progressTracks: string[];
  moveMaps: {
    nonReplacedMoveMap: Record<string, Datasworn.Move>;
  };
}

/** Turn a stored homebrew move into the draft the form edits. */
export function homebrewMoveToDraft(
  move: HomebrewMoveDocument,
): MoveFormDraft {
  return {
    label: move.label,
    text: move.text,
    replacesId: move.replacesId ?? undefined,
    type: move.type,
    stats: move.type === MoveType.ActionRoll ? move.stats : undefined,
    conditionMeters:
      move.type === MoveType.ActionRoll ? move.conditionMeters : undefined,
    assetControls:
      move.type === MoveType.ActionRoll ? move.assetControls : undefined,
    progressRollCategory:
      move.type === MoveType.ProgressRoll ? move.category : undefined,
    specialTracks:
      move.type === MoveType.SpecialTrack ? move.specialTracks : undefined,
  };
}

/** Turn a saved draft back into the stored record, exactly as today's form saves it. */
export function draftToHomebrewMove(
  draft: MoveFormDraft,
  homebrewId: string,
  categoryId: string,
): HomebrewMoveDocument {
  const genericMove: GenericHomebrewMove = {
    collectionId: homebrewId,
    categoryId,
    label: draft.label,
    text: draft.text,
    type: draft.type,
    replacesId: draft.replacesId ?? null,
  };

  if (draft.type === MoveType.NoRoll) {
    return { ...genericMove, type: MoveType.NoRoll };
  }
  if (draft.type === MoveType.ActionRoll) {
    return {
      ...genericMove,
      type: MoveType.ActionRoll,
      stats: draft.stats ?? [],
      conditionMeters: draft.conditionMeters ?? [],
      assetControls: draft.assetControls ?? [],
    };
  }
  if (draft.type === MoveType.ProgressRoll) {
    if (!draft.progressRollCategory) {
      throw new Error("Move had no progress category associated.");
    }
    return {
      ...genericMove,
      type: MoveType.ProgressRoll,
      category: draft.progressRollCategory,
    };
  }
  return {
    ...genericMove,
    type: MoveType.SpecialTrack,
    specialTracks: draft.specialTracks ?? [],
  };
}

/** Build the choices the form offers from the loaded rules. */
export function buildHomebrewMoveChoices(
  rules: HomebrewMoveChoicesSource,
  _homebrewMoves: Record<string, HomebrewMoveDocument>,
): MoveFormChoices {
  return {
    stats: rules.stats,
    conditionMeters: rules.conditionMeters,
    specialTracks: rules.specialTracks,
    progressTrackCategories: rules.progressTracks,
    moves: rules.moveMaps.nonReplacedMoveMap,
  };
}

export interface HomebrewMoveSaveOptions {
  createMove: (move: HomebrewMoveDocument) => Promise<void>;
  updateMove: (
    moveId: string,
    move: DocumentUpdate<HomebrewMoveDocument>,
  ) => Promise<void>;
  homebrewId: string;
  categoryId: string;
  existingMoveId?: string;
}

/**
 * The save callback the form calls. Resolves when the move is stored, rejects
 * with the refusal the form shows. Creates or updates exactly as today's form does.
 */
export function makeHomebrewMoveSaveCallback(
  options: HomebrewMoveSaveOptions,
): (draft: MoveFormDraft) => Promise<void> {
  return async (draft: MoveFormDraft) => {
    const move = draftToHomebrewMove(
      draft,
      options.homebrewId,
      options.categoryId,
    );
    if (options.existingMoveId) {
      await options.updateMove(options.existingMoveId, move);
    } else {
      await options.createMove(move);
    }
  };
}
