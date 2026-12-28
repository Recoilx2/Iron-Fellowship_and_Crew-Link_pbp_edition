import { Datasworn } from "@datasworn-community/core";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import {
  apply as applyThroughChangeModule,
  type RulesetChangeOutcome,
  type RulesetSnapshot,
} from "api-calls/rulesets/rulesetChangeModule";
import { dataswornPackageProblem } from "data/mountedRulesets";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { License } from "types/Datasworn";
import type {
  MoveFormChoices,
  MoveFormDraft,
} from "pages/Homebrew/HomebrewEditorPage/MovesSection/MoveDialog/MoveFormTypes";
import {
  applyChange,
  type RulesetChange,
  type RulesetChangeObject,
  type RulesetContent,
} from "../../../../supabase/functions/shared/rulesetChanges";

/**
 * The ruleset move adapter (#737): everything a ruleset's creator needs to
 * add, edit and remove a move by hand through the storage-free move form,
 * without the builder or a model. It turns a stored Datasworn move into
 * the form's draft, builds the form's choices from the ruleset's own
 * content, and turns a saved draft back into a ruleset change (#717):
 * an edit merges the draft onto the stored move, keeping every Datasworn
 * field the form doesn't show; an add builds a complete move whose id
 * sits in the picked category's namespace, unique within that category;
 * a remove is a remove change. Every write then goes through the one
 * ruleset change module; the save callback here runs the browser's
 * Datasworn validator over the result before any apply call, and throws
 * the refusal's own words so the form shows them and nothing is saved.
 */

type MoveRecord = Record<string, unknown>;

export type RulesetMoveChangeResult =
  | { change: RulesetChange }
  | { refused: string };

const DEFAULT_SOURCE: Datasworn.SourceInfo = {
  title: "Homebrew Content",
  authors: [],
  date: "2000-01-01",
  url: "",
  license: License.None,
};

function isRecord(value: unknown): value is MoveRecord {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

function cloneRecord<T extends object>(value: T): MoveRecord {
  return JSON.parse(JSON.stringify(value)) as MoveRecord;
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

/** The move categories of a content's moves section, nested ones included. */
function walkCategories(
  section: unknown,
  visit: (category: MoveRecord) => void,
): void {
  if (!isRecord(section)) return;
  for (const node of Object.values(section)) {
    if (!isRecord(node)) continue;
    visit(node);
    walkCategories(node.collections, visit);
  }
}

/** Every move category in the ruleset, as the category picker's choices. */
export function listRulesetMoveCategories(
  content: RulesetContent,
): { id: string; label: string }[] {
  const categories: { id: string; label: string }[] = [];
  walkCategories(content.moves, (category) => {
    if (typeof category._id === "string" && typeof category.name === "string") {
      categories.push({ id: category._id, label: category.name });
    }
  });
  return categories;
}

function findCategory(
  content: RulesetContent,
  categoryId: string,
): MoveRecord | null {
  let found: MoveRecord | null = null;
  walkCategories(content.moves, (category) => {
    if (!found && category._id === categoryId) {
      found = category;
    }
  });
  return found;
}

/** One stored move and the category holding it, by the move's id. */
export function findRulesetMove(
  content: RulesetContent,
  moveId: string,
): { move: Datasworn.Move; categoryId: string } | null {
  let found: { move: Datasworn.Move; categoryId: string } | null = null;
  walkCategories(content.moves, (category) => {
    if (found) return;
    const contents = isRecord(category.contents) ? category.contents : {};
    for (const candidate of Object.values(contents)) {
      if (isRecord(candidate) && candidate._id === moveId) {
        found = {
          move: candidate as unknown as Datasworn.Move,
          categoryId: String(category._id),
        };
        return;
      }
    }
  });
  return found;
}

/** Every stored move in the ruleset, nested categories included. */
function allMoves(content: RulesetContent): MoveRecord[] {
  const moves: MoveRecord[] = [];
  walkCategories(content.moves, (category) => {
    const contents = isRecord(category.contents) ? category.contents : {};
    for (const candidate of Object.values(contents)) {
      if (isRecord(candidate)) moves.push(candidate);
    }
  });
  return moves;
}

function triggerOf(move: MoveRecord): MoveRecord {
  return isRecord(move.trigger) ? move.trigger : {};
}

function conditionsOf(move: MoveRecord): MoveRecord[] {
  const conditions = triggerOf(move).conditions;
  return Array.isArray(conditions)
    ? conditions.filter(isRecord)
    : [];
}

/** Every roll option of every trigger condition, in order. */
function rollOptionsOf(move: MoveRecord): MoveRecord[] {
  const options: MoveRecord[] = [];
  for (const condition of conditionsOf(move)) {
    const rollOptions = condition.roll_options;
    if (Array.isArray(rollOptions)) {
      for (const option of rollOptions) {
        if (isRecord(option)) options.push(option);
      }
    }
  }
  return options;
}

/** The values of one roll-option kind (stat, condition_meter, control), in order, without repeats. */
function optionValues(move: MoveRecord, using: string, key: string): string[] {
  const values: string[] = [];
  for (const option of rollOptionsOf(move)) {
    if (option.using !== using) continue;
    const value = option[key];
    if (typeof value === "string" && !values.includes(value)) {
      values.push(value);
    }
  }
  return values;
}

/** The `using` value of every roll option, without repeats (a special-track move's tracks). */
function usingValues(move: MoveRecord): string[] {
  const values: string[] = [];
  for (const option of rollOptionsOf(move)) {
    if (typeof option.using === "string" && !values.includes(option.using)) {
      values.push(option.using);
    }
  }
  return values;
}

const ROLL_TYPE_BY_FORM_TYPE: Record<MoveType, string> = {
  [MoveType.ActionRoll]: "action_roll",
  [MoveType.NoRoll]: "no_roll",
  [MoveType.ProgressRoll]: "progress_roll",
  [MoveType.SpecialTrack]: "special_track",
};

const FORM_TYPE_BY_ROLL_TYPE: Record<string, MoveType> = {
  action_roll: MoveType.ActionRoll,
  no_roll: MoveType.NoRoll,
  progress_roll: MoveType.ProgressRoll,
  special_track: MoveType.SpecialTrack,
};

/** Turn a stored Datasworn move into the draft the form edits. */
export function rulesetMoveToDraft(move: Datasworn.Move): MoveFormDraft {
  const record = cloneRecord(move);
  const type =
    FORM_TYPE_BY_ROLL_TYPE[String(record.roll_type)] ?? MoveType.NoRoll;
  const replaces = Array.isArray(record.replaces)
    ? record.replaces.filter((entry): entry is string => typeof entry === "string")
    : [];
  const tracks = isRecord(record.tracks) ? record.tracks : null;

  const draft: MoveFormDraft = {
    label: typeof record.name === "string" ? record.name : "",
    text: typeof record.text === "string" ? record.text : "",
    replacesId: replaces[0],
    type,
  };
  if (type === MoveType.ActionRoll) {
    draft.stats = optionValues(record, "stat", "stat");
    draft.conditionMeters = optionValues(
      record,
      "condition_meter",
      "condition_meter",
    );
    draft.assetControls = optionValues(record, "asset_control", "control");
  }
  if (type === MoveType.ProgressRoll) {
    draft.progressRollCategory =
      typeof tracks?.category === "string" ? tracks.category : undefined;
  }
  if (type === MoveType.SpecialTrack) {
    draft.specialTracks = usingValues(record);
  }
  return draft;
}

/**
 * The choices the form offers, built from the ruleset's own content: its
 * stats, condition meters and special tracks from its rules section, its
 * progress track categories from its progress moves, its asset control
 * keys from its assets' controls, and its move categories. Moves it may
 * replace are empty: a hand-written move replaces nothing here.
 */
export function buildRulesetMoveChoices(
  content: RulesetContent,
): MoveFormChoices {
  const rules = isRecord(content.rules) ? content.rules : {};
  const progressTrackCategories: string[] = [];
  for (const move of allMoves(content)) {
    if (move.roll_type !== "progress_roll") continue;
    const tracks = isRecord(move.tracks) ? move.tracks : null;
    if (
      typeof tracks?.category === "string" &&
      !progressTrackCategories.includes(tracks.category)
    ) {
      progressTrackCategories.push(tracks.category);
    }
  }

  const assetControls: string[] = [];
  const collectControls = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(collectControls);
      return;
    }
    if (!isRecord(value)) return;
    if (isRecord(value.controls)) {
      for (const key of Object.keys(value.controls)) {
        if (!assetControls.includes(key)) assetControls.push(key);
      }
    }
    Object.values(value).forEach(collectControls);
  };
  collectControls(content.assets);

  return {
    stats: (isRecord(rules.stats) ? rules.stats : {}) as MoveFormChoices["stats"],
    conditionMeters: (isRecord(rules.condition_meters)
      ? rules.condition_meters
      : {}) as MoveFormChoices["conditionMeters"],
    specialTracks: (isRecord(rules.special_tracks)
      ? rules.special_tracks
      : {}) as MoveFormChoices["specialTracks"],
    progressTrackCategories,
    moves: {},
    assetControls,
    moveCategories: listRulesetMoveCategories(content),
  };
}

function conditionId(moveId: string, index: number): string {
  const path = moveId.startsWith("move:") ? moveId.slice("move:".length) : moveId;
  return `move.condition:${path}.${index}`;
}

function outcomeId(moveId: string, outcome: string): string {
  const path = moveId.startsWith("move:") ? moveId.slice("move:".length) : moveId;
  return `move.outcome:${path}.${outcome}`;
}

function defaultOutcomes(moveId: string): MoveRecord {
  return {
    strong_hit: { _id: outcomeId(moveId, "strong_hit"), text: "" },
    weak_hit: { _id: outcomeId(moveId, "weak_hit"), text: "" },
    miss: { _id: outcomeId(moveId, "miss"), text: "" },
  };
}

/** The trigger conditions an action-roll draft describes: one per kind it picked. */
function actionRollConditions(
  moveId: string,
  draft: MoveFormDraft,
): MoveRecord[] {
  const conditions: MoveRecord[] = [];
  const stats = draft.stats ?? [];
  const conditionMeters = draft.conditionMeters ?? [];
  const assetControls = draft.assetControls ?? [];
  if (stats.length > 0) {
    conditions.push({
      _id: conditionId(moveId, conditions.length),
      method: "player_choice",
      roll_options: stats.map((stat) => ({ using: "stat", stat })),
    });
  }
  if (conditionMeters.length > 0) {
    conditions.push({
      _id: conditionId(moveId, conditions.length),
      method: "player_choice",
      roll_options: conditionMeters.map((conditionMeter) => ({
        using: "condition_meter",
        condition_meter: conditionMeter,
      })),
    });
  }
  if (assetControls.length > 0) {
    conditions.push({
      _id: conditionId(moveId, conditions.length),
      method: "player_choice",
      roll_options: assetControls.map((control) => ({
        using: "asset_control",
        control,
        assets: ["*"],
      })),
    });
  }
  return conditions;
}

/** The trigger conditions a special-track draft describes. */
function specialTrackConditions(
  moveId: string,
  draft: MoveFormDraft,
): MoveRecord[] {
  return [
    {
      _id: conditionId(moveId, 0),
      method: "player_choice",
      roll_options: (draft.specialTracks ?? []).map((using) => ({ using })),
    },
  ];
}

/**
 * Sets a move record's roll-type parts from the draft: its trigger
 * conditions, tracks, outcomes and momentum-burn flag. Used when the
 * draft's type is (or becomes) the record's; the move's other fields --
 * source, oracles, tags, outcomes already written -- stand.
 */
function applyDraftRollParts(
  record: MoveRecord,
  draft: MoveFormDraft,
  moveId: string,
): void {
  const rollType = ROLL_TYPE_BY_FORM_TYPE[draft.type];
  record.roll_type = rollType;
  const triggerText =
    typeof triggerOf(record).text === "string"
      ? String(triggerOf(record).text)
      : "";

  if (draft.type === MoveType.NoRoll) {
    delete record.tracks;
    record.outcomes = null;
    record.allow_momentum_burn = false;
    record.trigger = { text: triggerText, conditions: [] };
    return;
  }

  if (!isRecord(record.outcomes)) {
    record.outcomes = defaultOutcomes(moveId);
  }
  delete record.tracks;

  if (draft.type === MoveType.ActionRoll) {
    record.allow_momentum_burn = true;
    record.trigger = {
      text: triggerText,
      conditions: actionRollConditions(moveId, draft),
    };
    return;
  }
  if (draft.type === MoveType.ProgressRoll) {
    record.allow_momentum_burn = false;
    record.tracks = { category: draft.progressRollCategory ?? "" };
    record.trigger = {
      text: triggerText,
      conditions: [
        {
          _id: conditionId(moveId, 0),
          method: "progress_roll",
          roll_options: [{ using: "progress_track" }],
        },
      ],
    };
    return;
  }
  record.allow_momentum_burn = false;
  record.trigger = {
    text: triggerText,
    conditions: specialTrackConditions(moveId, draft),
  };
}

/**
 * The stored move a saved draft edits: the stored move with the fields
 * the form shows replaced by the draft's, and every other field kept.
 * When the draft's picks are unchanged (the common save without touching
 * them) the roll parts stand exactly as stored, so per-condition texts
 * and methods the form cannot show survive an edit.
 */
export function mergeDraftOntoMove(
  stored: Datasworn.Move,
  draft: MoveFormDraft,
): RulesetChangeObject {
  const record = cloneRecord(stored) as MoveRecord;
  const moveId = String(record._id);
  record.name = draft.label;
  record.text = draft.text;

  const storedReplaces = Array.isArray(record.replaces)
    ? record.replaces.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  if (draft.replacesId !== storedReplaces?.[0]) {
    if (draft.replacesId) {
      record.replaces = [draft.replacesId];
    } else {
      delete record.replaces;
    }
  }

  const wantedRollType = ROLL_TYPE_BY_FORM_TYPE[draft.type];
  if (record.roll_type !== wantedRollType) {
    applyDraftRollParts(record, draft, moveId);
    return record;
  }

  if (draft.type === MoveType.ActionRoll) {
    const unchanged =
      sameList(draft.stats ?? [], optionValues(record, "stat", "stat")) &&
      sameList(
        draft.conditionMeters ?? [],
        optionValues(record, "condition_meter", "condition_meter"),
      ) &&
      sameList(
        draft.assetControls ?? [],
        optionValues(record, "asset_control", "control"),
      );
    if (!unchanged) {
      record.trigger = {
        ...triggerOf(record),
        conditions: actionRollConditions(moveId, draft),
      };
    }
  } else if (draft.type === MoveType.ProgressRoll) {
    if (draft.progressRollCategory) {
      const tracks = isRecord(record.tracks) ? record.tracks : {};
      record.tracks = { ...tracks, category: draft.progressRollCategory };
    }
  } else if (draft.type === MoveType.SpecialTrack) {
    if (!sameList(draft.specialTracks ?? [], usingValues(record))) {
      record.trigger = {
        ...triggerOf(record),
        conditions: specialTrackConditions(moveId, draft),
      };
    }
  }
  return record;
}

/** The complete new move a saved draft adds, under `moveId`, sourced as its category is. */
function buildAddedMove(
  draft: MoveFormDraft,
  moveId: string,
  source: Datasworn.SourceInfo,
): RulesetChangeObject {
  const record: MoveRecord = {
    _id: moveId,
    type: "move",
    name: draft.label,
    text: draft.text,
    _source: cloneRecord(source),
  };
  if (draft.replacesId) {
    record.replaces = [draft.replacesId];
  }
  applyDraftRollParts(record, draft, moveId);
  return record;
}

function categorySource(category: MoveRecord): Datasworn.SourceInfo {
  return isRecord(category._source)
    ? (cloneRecord(category._source) as unknown as Datasworn.SourceInfo)
    : DEFAULT_SOURCE;
}

/** The refusal for a progress-roll draft with no progress track category picked. */
function progressCategoryProblem(draft: MoveFormDraft): string | null {
  if (draft.type !== MoveType.ProgressRoll) return null;
  return draft.progressRollCategory
    ? null
    : "Pick a progress track category for this progress roll.";
}

/** The add change for a saved draft, in the category the creator picked. */
export function rulesetMoveAddChange(
  content: RulesetContent,
  draft: MoveFormDraft,
): RulesetMoveChangeResult {
  const progressProblem = progressCategoryProblem(draft);
  if (progressProblem) return { refused: progressProblem };
  if (!draft.moveCategoryId) {
    return { refused: "Pick a move category for the new move." };
  }
  const category = findCategory(content, draft.moveCategoryId);
  if (!category) {
    return {
      refused: `move category ${draft.moveCategoryId} was not found`,
    };
  }
  const categoryId = String(category._id);
  const namespace = categoryId.startsWith("move_category:")
    ? categoryId.slice("move_category:".length)
    : null;
  if (!namespace) {
    return { refused: `move category ${categoryId} has no move namespace` };
  }
  let slug: string;
  try {
    slug = convertIdPart(draft.label);
  } catch (e) {
    return { refused: e instanceof Error ? e.message : String(e) };
  }
  const contents = isRecord(category.contents) ? category.contents : {};
  const taken = new Set(Object.keys(contents));
  for (const candidate of Object.values(contents)) {
    if (isRecord(candidate) && typeof candidate._id === "string") {
      taken.add(String(candidate._id).split("/").pop() ?? "");
    }
  }
  let candidate = slug;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${slug}_${suffix}`;
    suffix += 1;
  }
  const moveId = `move:${namespace}/${candidate}`;
  return {
    change: {
      kind: "move",
      operation: "add",
      targetId: moveId,
      parentId: categoryId,
      object: buildAddedMove(draft, moveId, categorySource(category)),
    },
  };
}

/** The edit change for a saved draft, merged onto the stored move. */
export function rulesetMoveEditChange(
  content: RulesetContent,
  moveId: string,
  draft: MoveFormDraft,
): RulesetMoveChangeResult {
  const progressProblem = progressCategoryProblem(draft);
  if (progressProblem) return { refused: progressProblem };
  const located = findRulesetMove(content, moveId);
  if (!located) {
    return { refused: `move ${moveId} was not found` };
  }
  return {
    change: {
      kind: "move",
      operation: "edit",
      targetId: moveId,
      parentId: located.categoryId,
      object: mergeDraftOntoMove(located.move, draft),
    },
  };
}

/** The remove change for a stored move. */
export function rulesetMoveRemoveChange(
  content: RulesetContent,
  moveId: string,
): RulesetMoveChangeResult {
  const located = findRulesetMove(content, moveId);
  if (!located) {
    return { refused: `move ${moveId} was not found` };
  }
  return {
    change: {
      kind: "move",
      operation: "remove",
      targetId: moveId,
      parentId: located.categoryId,
    },
  };
}

export interface RulesetMoveSaveOptions {
  snapshot: RulesetSnapshot;
  rulesetId: string;
  /** Refreshes the snapshot after a database refusal, as the module asks. */
  refresh: () => Promise<unknown>;
  /** The move being edited; absent adds a new move. */
  existingMoveId?: string;
  /** Called with the snapshot the successful save leaves. */
  onApplied?: (snapshot: RulesetSnapshot) => void;
  /** The module's apply, injectable so a test can prove no call is made. */
  applyChangeFn?: (
    snapshot: RulesetSnapshot,
    change: RulesetChange,
    options: { rulesetId: string; refresh: () => Promise<unknown> },
  ) => Promise<RulesetChangeOutcome>;
  /** The validator the changed content must pass before any apply call. */
  validate?: (content: RulesetContent) => string;
}

/**
 * The save callback the move form calls for a ruleset move. It builds the
 * change, runs the browser's Datasworn validator over the content the
 * change would leave, and only then applies it through the ruleset
 * change module (#717). A refusal at any step throws its own words, so
 * the form shows them, stays open with what was typed, and nothing is
 * saved.
 */
export function makeRulesetMoveSaveCallback(
  options: RulesetMoveSaveOptions,
): (draft: MoveFormDraft) => Promise<void> {
  const validate =
    options.validate ?? ((content: RulesetContent) => dataswornPackageProblem(content));
  const applyFn = options.applyChangeFn ?? applyThroughChangeModule;
  return async (draft: MoveFormDraft) => {
    const built = options.existingMoveId
      ? rulesetMoveEditChange(
          options.snapshot.content,
          options.existingMoveId,
          draft,
        )
      : rulesetMoveAddChange(options.snapshot.content, draft);
    if ("refused" in built) {
      throw new Error(built.refused);
    }
    const checked = applyChange(
      {
        content: options.snapshot.content,
        settings: options.snapshot.settings,
      },
      built.change,
      validate,
    );
    if ("refused" in checked) {
      throw new Error(checked.refused);
    }
    const outcome = await applyFn(options.snapshot, built.change, {
      rulesetId: options.rulesetId,
      refresh: options.refresh,
    });
    if ("refused" in outcome) {
      throw new Error(outcome.refused);
    }
    options.onApplied?.(outcome.snapshot);
  };
}
