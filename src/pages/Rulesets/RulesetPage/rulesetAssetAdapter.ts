import { Datasworn } from "@datasworn-community/core";
import {
  HomebrewAssetControl,
  HomebrewAssetOption,
} from "api-calls/homebrew/assets/assets/_homebrewAssets.type";
import type {
  RulesetChangeOutcome,
  RulesetSnapshot,
} from "api-calls/rulesets/rulesetChangeModule";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { isRecord } from "functions/isRecord";

import type {
  AssetFormChoices,
  AssetFormDraft,
} from "pages/Homebrew/HomebrewEditorPage/AssetsSection/Assets/AssetFormTypes";
import type {
  RulesetChange,
  RulesetChangeObject,
  RulesetContent,
} from "../../../../supabase/functions/shared/rulesetChanges";
import {
  allocateRulesetItemId,
  cloneRulesetJson,
  findRulesetCollection,
  findRulesetItem,
  listRulesetCollections,
  makeRulesetItemSaveCallback,
  rulesetCollectionSource,
  type RulesetAdapterRecord,
} from "./rulesetAdapterShared";

/**
 * The ruleset asset adapter (#739): everything a ruleset's creator
 * needs to add, edit and remove an asset by hand through the
 * storage-free asset form, following the move (#737) and oracle table
 * (#738) adapters. It turns a stored Datasworn asset into the form's
 * draft (name, requirement, abilities, options and controls as the form
 * shows them), builds the form's choices from the ruleset's own content
 * (its asset collections, offered only when adding), and turns a saved
 * draft back into a ruleset change (#717): an edit merges the draft
 * onto the stored asset, keeping every Datasworn field the form doesn't
 * show (an ability's enhancements, a control's moves, a select's choice
 * records); an add builds a complete asset whose id sits in the picked
 * collection's namespace, unique within that collection; a remove is a
 * remove change. Every write then goes through the one ruleset change
 * module; the save callback here runs the browser's Datasworn validator
 * over the result before any apply call, and throws the refusal's own
 * words so the form shows them and nothing is saved.
 */

type AssetRecord = RulesetAdapterRecord;

export type RulesetAssetChangeResult =
  | { change: RulesetChange }
  | { refused: string };

/**
 * Every asset collection in the ruleset that holds assets of its own,
 * as the collection picker's choices. Collections that only enhance
 * another's assets are left out, as the Assets tab and the character
 * picker leave them out: a new asset filed there would vanish.
 */
export function listRulesetAssetCollections(
  content: RulesetContent,
): { id: string; label: string }[] {
  return listRulesetCollections(
    content.assets,
    (collection) =>
      !(Array.isArray(collection.enhances) && collection.enhances.length > 0),
  );
}

/** One stored asset and the collection holding it, by the asset's id. */
export function findRulesetAsset(
  content: RulesetContent,
  assetId: string,
): { asset: Datasworn.Asset; collectionId: string } | null {
  const found = findRulesetItem(content.assets, assetId);
  return found
    ? {
        asset: found.record as unknown as Datasworn.Asset,
        collectionId: found.collectionId,
      }
    : null;
}

/** A stored dictionary field's choice labels, in order. */
function choiceLabels(field: AssetRecord): string[] {
  const choices = isRecord(field.choices) ? field.choices : {};
  return Object.values(choices).map((choice) => {
    if (isRecord(choice) && typeof choice.label === "string") {
      return choice.label;
    }
    return "";
  });
}

/**
 * The form type a stored control field shows as, or null where the form
 * has no such control. A card flip shows as the form's checkbox: it
 * carries the same shown fields, and its stored field_type stands when
 * the draft is merged back.
 */
function storedControlFormType(fieldType: unknown): string | null {
  switch (fieldType) {
    case "condition_meter":
      return "conditionMeter";
    case "select_enhancement":
      return "select";
    case "checkbox":
    case "card_flip":
      return "checkbox";
    default:
      return null;
  }
}

/** The form type a stored option field shows as, or null where the form has none. */
function storedOptionFormType(fieldType: unknown): string | null {
  switch (fieldType) {
    case "text":
      return "text";
    case "select_value":
    case "select_enhancement":
      return "select";
    default:
      return null;
  }
}

function storedControlsOf(record: AssetRecord): [string, AssetRecord][] {
  const controls = isRecord(record.controls) ? record.controls : {};
  return Object.entries(controls).filter(
    (entry): entry is [string, AssetRecord] => isRecord(entry[1]),
  );
}

function storedOptionsOf(record: AssetRecord): [string, AssetRecord][] {
  const options = isRecord(record.options) ? record.options : {};
  return Object.entries(options).filter(
    (entry): entry is [string, AssetRecord] => isRecord(entry[1]),
  );
}

function storedAbilitiesOf(record: AssetRecord): AssetRecord[] {
  return Array.isArray(record.abilities)
    ? record.abilities.filter(isRecord)
    : [];
}

/** Turn a stored Datasworn asset into the draft the form edits. */
export function rulesetAssetToDraft(
  asset: Datasworn.Asset,
): AssetFormDraft {
  const record = cloneRulesetJson(asset);
  const replaces = Array.isArray(record.replaces)
    ? record.replaces.filter(
        (entry): entry is string => typeof entry === "string",
      )
    : [];

  const abilities = storedAbilitiesOf(record).map((ability) => {
    const draftAbility: AssetFormDraft["abilities"][number] = {
      text: typeof ability.text === "string" ? ability.text : "",
    };
    if (typeof ability.name === "string") {
      draftAbility.name = ability.name;
    }
    if (typeof ability.enabled === "boolean") {
      draftAbility.defaultEnabled = ability.enabled;
    }
    return draftAbility;
  });

  const options: HomebrewAssetOption[] = [];
  for (const [, option] of storedOptionsOf(record)) {
    const formType = storedOptionFormType(option.field_type);
    const label = typeof option.label === "string" ? option.label : "";
    if (formType === "text") {
      options.push({ type: "text", label });
    } else if (formType === "select") {
      options.push({ type: "select", label, options: choiceLabels(option) });
    }
  }

  const controls: HomebrewAssetControl[] = [];
  for (const [, control] of storedControlsOf(record)) {
    const formType = storedControlFormType(control.field_type);
    const label = typeof control.label === "string" ? control.label : "";
    if (formType === "conditionMeter") {
      controls.push({
        type: "conditionMeter",
        label,
        min: typeof control.min === "number" ? control.min : 0,
        max: typeof control.max === "number" ? control.max : 5,
      });
    } else if (formType === "select") {
      controls.push({
        type: "select",
        label,
        options: choiceLabels(control),
      });
    } else if (formType === "checkbox") {
      controls.push({ type: "checkbox", label });
    }
  }

  return {
    label: typeof record.name === "string" ? record.name : "",
    requirement:
      typeof record.requirement === "string" ? record.requirement : undefined,
    replacesId: replaces[0],
    abilities,
    options,
    controls,
  };
}

/**
 * The choices the form offers, built from the ruleset's own content: its
 * asset collections for the add picker. Assets it may replace are empty:
 * a hand-written asset replaces nothing here.
 */
export function buildRulesetAssetChoices(
  content: RulesetContent,
): AssetFormChoices {
  return {
    existingAssetIds: [],
    assets: {},
    collections: listRulesetAssetCollections(content),
  };
}

/** A fresh ability id for an added ability, in the shipped assets' shape. */
function addedAbilityId(assetId: string, index: number): string {
  const path = assetId.startsWith("asset:")
    ? assetId.slice("asset:".length)
    : assetId;
  return `asset.ability:${path}.${index}`;
}

/** The complete new ability a saved draft adds, under `assetId`. */
function buildAddedAbility(
  draftAbility: AssetFormDraft["abilities"][number],
  assetId: string,
  index: number,
): AssetRecord {
  const ability: AssetRecord = {
    _id: addedAbilityId(assetId, index),
    text: draftAbility.text,
    enabled: draftAbility.defaultEnabled ?? false,
    moves: {},
    oracles: {},
    options: {},
    controls: {},
  };
  if (draftAbility.name) {
    ability.name = draftAbility.name;
  }
  return ability;
}

/** The choice records a select draft keeps from the stored field, by label. */
function mergedChoices(
  stored: AssetRecord | undefined,
  draftOptions: string[] | undefined,
): AssetRecord {
  const storedChoices = stored && isRecord(stored.choices) ? stored.choices : {};
  const byLabel = new Map<string, [string, AssetRecord]>();
  for (const [key, choice] of Object.entries(storedChoices)) {
    if (isRecord(choice) && typeof choice.label === "string") {
      byLabel.set(choice.label, [key, choice]);
    }
  }
  const choices: AssetRecord = {};
  for (const label of draftOptions ?? []) {
    const kept = byLabel.get(label);
    if (kept) {
      choices[kept[0]] = cloneRulesetJson(kept[1]);
    } else {
      choices[label] = { label, choice_type: "choice" };
    }
  }
  return choices;
}

/** The dictionary key a draft field labels itself by, keeping the stored key where the label is unchanged. */
function fieldKey(
  label: string,
  storedKey: string | undefined,
  storedLabel: string | undefined,
): string {
  if (storedKey !== undefined && storedLabel === label) {
    return storedKey;
  }
  try {
    return convertIdPart(label);
  } catch {
    return storedKey ?? label;
  }
}

/** The fresh control record a saved draft adds, in the homebrew conversion's shape. */
function buildAddedControl(control: HomebrewAssetControl): AssetRecord {
  if (control.type === "checkbox") {
    return {
      field_type: "checkbox",
      label: control.label,
      value: false,
      is_impact: false,
      disables_asset: false,
    };
  }
  if (control.type === "select") {
    return {
      field_type: "select_enhancement",
      label: control.label,
      // A select's value is a choice key or null in Datasworn, never
      // the empty string the homebrew converter writes.
      value: null,
      choices: mergedChoices(undefined, control.options),
    };
  }
  return {
    field_type: "condition_meter",
    label: control.label,
    value: control.max ?? 5,
    max: control.max ?? 5,
    min: control.min ?? 0,
    rollable: true,
    controls: {},
  };
}

/** The stored control a saved draft edits: shown fields replaced, every other kept. */
function mergeControl(
  stored: AssetRecord | undefined,
  draftControl: HomebrewAssetControl,
): AssetRecord {
  if (!stored) {
    return buildAddedControl(draftControl);
  }
  if (storedControlFormType(stored.field_type) !== draftControl.type) {
    return buildAddedControl(draftControl);
  }
  const record = cloneRulesetJson(stored);
  record.label = draftControl.label;
  if (draftControl.type === "conditionMeter") {
    record.min = draftControl.min ?? 0;
    record.max = draftControl.max ?? 5;
  } else if (draftControl.type === "select") {
    record.choices = mergedChoices(stored, draftControl.options);
  }
  return record;
}

/** The fresh option record a saved draft adds, in the homebrew conversion's shape. */
function buildAddedOption(option: HomebrewAssetOption): AssetRecord {
  if (option.type === "text") {
    return { label: option.label, field_type: "text", value: "" };
  }
  return {
    label: option.label,
    field_type: "select_enhancement",
    value: null,
    choices: mergedChoices(undefined, option.options),
  };
}

/** The stored option a saved draft edits: shown fields replaced, every other kept. */
function mergeOption(
  stored: AssetRecord | undefined,
  draftOption: HomebrewAssetOption,
): AssetRecord {
  if (!stored) {
    return buildAddedOption(draftOption);
  }
  if (storedOptionFormType(stored.field_type) !== draftOption.type) {
    return buildAddedOption(draftOption);
  }
  const record = cloneRulesetJson(stored);
  record.label = draftOption.label;
  if (draftOption.type === "select") {
    record.choices = mergedChoices(stored, draftOption.options);
  }
  return record;
}

/**
 * Which stored dictionary entry each draft field merges onto, by
 * label first: deleting an earlier field must not carry its stored
 * record (choices, enhancements) onto the next field. A draft field
 * whose label matches no standing stored field falls back to the
 * stored entry at its position, then to any still-unmatched entry;
 * only a field matched to nothing is built fresh.
 */
function matchStoredFields<T extends AssetRecord>(
  storedEntries: [string, T][],
  draftLabels: string[],
): ([string, T] | undefined)[] {
  const used = new Set<number>();
  return draftLabels.map((label, index) => {
    let found = storedEntries.findIndex(
      ([, stored], entryIndex) =>
        !used.has(entryIndex) && stored.label === label,
    );
    if (found < 0 && storedEntries[index] && !used.has(index)) {
      found = index;
    }
    if (found < 0) {
      found = storedEntries.findIndex(
        (_entry, entryIndex) => !used.has(entryIndex),
      );
    }
    if (found < 0) return undefined;
    used.add(found);
    return storedEntries[found];
  });
}

/**
 * The stored asset a saved draft edits: the stored asset with the fields
 * the form shows replaced by the draft's, and every other field kept.
 * Abilities match their stored records by name and text, options and
 * controls by label, so deleting one entry keeps every survivor's own
 * stored record (ids, enhancements, a control's moves and value, a
 * select's choice records) with the draft laid over it; only entries
 * matched to nothing are built fresh.
 */
export function mergeDraftOntoAsset(
  stored: Datasworn.Asset,
  draft: AssetFormDraft,
): RulesetChangeObject {
  const record = cloneRulesetJson(stored) as AssetRecord;
  const assetId = String(record._id);
  record.name = draft.label;

  if (draft.requirement !== undefined) {
    if (draft.requirement) {
      record.requirement = draft.requirement;
    } else {
      delete record.requirement;
    }
  }

  const storedReplaces = Array.isArray(record.replaces)
    ? record.replaces.filter(
        (entry): entry is string => typeof entry === "string",
      )
    : undefined;
  if (draft.replacesId !== storedReplaces?.[0]) {
    if (draft.replacesId) {
      record.replaces = [draft.replacesId];
    } else {
      delete record.replaces;
    }
  }

  const storedAbilities = storedAbilitiesOf(record);
  const abilityNameOf = (ability: AssetRecord): string | undefined =>
    typeof ability.name === "string" && ability.name
      ? ability.name
      : undefined;
  const usedAbilities = new Set<number>();
  const matchAbility = (
    draftAbility: AssetFormDraft["abilities"][number],
    index: number,
  ): AssetRecord | undefined => {
    const draftName = draftAbility.name || undefined;
    let found = storedAbilities.findIndex(
      (stored, abilityIndex) =>
        !usedAbilities.has(abilityIndex) &&
        abilityNameOf(stored) === draftName &&
        stored.text === draftAbility.text,
    );
    if (found < 0 && draftName) {
      found = storedAbilities.findIndex(
        (stored, abilityIndex) =>
          !usedAbilities.has(abilityIndex) &&
          abilityNameOf(stored) === draftName,
      );
    }
    if (found < 0 && storedAbilities[index] && !usedAbilities.has(index)) {
      found = index;
    }
    if (found < 0) {
      found = storedAbilities.findIndex(
        (_stored, abilityIndex) => !usedAbilities.has(abilityIndex),
      );
    }
    if (found < 0) return undefined;
    usedAbilities.add(found);
    return storedAbilities[found];
  };
  record.abilities = draft.abilities.map((draftAbility, index) => {
    const surviving = matchAbility(draftAbility, index);
    if (!surviving) {
      return buildAddedAbility(draftAbility, assetId, index);
    }
    const ability = cloneRulesetJson(surviving);
    ability.text = draftAbility.text;
    if (draftAbility.name) {
      ability.name = draftAbility.name;
    } else {
      delete ability.name;
    }
    if (draftAbility.defaultEnabled !== undefined) {
      ability.enabled = draftAbility.defaultEnabled;
    }
    return ability;
  });

  const storedOptions = storedOptionsOf(record);
  if (draft.options.length > 0 || storedOptions.length > 0) {
    const options: AssetRecord = {};
    const matchedOptions = matchStoredFields(
      storedOptions,
      draft.options.map((option) => option.label),
    );
    draft.options.forEach((draftOption, index) => {
      const storedEntry = matchedOptions[index];
      const storedOption = storedEntry?.[1];
      const key = fieldKey(
        draftOption.label,
        storedEntry?.[0],
        typeof storedOption?.label === "string"
          ? storedOption.label
          : undefined,
      );
      options[key] = mergeOption(storedOption, draftOption);
    });
    record.options = options;
  }

  const storedControls = storedControlsOf(record);
  if (draft.controls.length > 0 || storedControls.length > 0) {
    const controls: AssetRecord = {};
    const matchedControls = matchStoredFields(
      storedControls,
      draft.controls.map((control) => control.label),
    );
    draft.controls.forEach((draftControl, index) => {
      const storedEntry = matchedControls[index];
      const storedControl = storedEntry?.[1];
      const key = fieldKey(
        draftControl.label,
        storedEntry?.[0],
        typeof storedControl?.label === "string"
          ? storedControl.label
          : undefined,
      );
      controls[key] = mergeControl(storedControl, draftControl);
    });
    record.controls = controls;
  }

  return record;
}

/** The complete new asset a saved draft adds, under `assetId`, in its collection's category. */
function buildAddedAsset(
  draft: AssetFormDraft,
  assetId: string,
  collectionName: string,
  source: Datasworn.SourceInfo,
): RulesetChangeObject {
  const record: AssetRecord = {
    _id: assetId,
    type: "asset",
    name: draft.label,
    category: collectionName,
    _source: cloneRulesetJson(source),
    count_as_impact: false,
    shared: false,
    abilities: draft.abilities.map((draftAbility, index) =>
      buildAddedAbility(draftAbility, assetId, index),
    ),
    options: Object.fromEntries(
      draft.options.map((option) => [
        fieldKey(option.label, undefined, undefined),
        buildAddedOption(option),
      ]),
    ),
    controls: Object.fromEntries(
      draft.controls.map((control) => [
        fieldKey(control.label, undefined, undefined),
        buildAddedControl(control),
      ]),
    ),
  };
  if (draft.requirement) {
    record.requirement = draft.requirement;
  }
  if (draft.replacesId) {
    record.replaces = [draft.replacesId];
  }
  return record;
}

/** The add change for a saved draft, in the collection the creator picked. */
export function rulesetAssetAddChange(
  content: RulesetContent,
  draft: AssetFormDraft,
): RulesetAssetChangeResult {
  if (!draft.assetCollectionId) {
    return { refused: "Pick an asset collection for the new asset." };
  }
  const collection = findRulesetCollection(
    content.assets,
    draft.assetCollectionId,
  );
  if (!collection) {
    return {
      refused: `asset collection ${draft.assetCollectionId} was not found`,
    };
  }
  const allocated = allocateRulesetItemId({
    collection,
    label: draft.label,
    idPrefix: "asset:",
    namespacePrefix: "asset_collection:",
    parentNoun: "asset collection",
    objectNoun: "asset",
  });
  if ("refused" in allocated) return allocated;
  return {
    change: {
      kind: "asset",
      operation: "add",
      targetId: allocated.targetId,
      parentId: allocated.parentId,
      object: buildAddedAsset(
        draft,
        allocated.targetId,
        typeof collection.name === "string" ? collection.name : "",
        rulesetCollectionSource(collection),
      ),
    },
  };
}

/** The edit change for a saved draft, merged onto the stored asset. */
export function rulesetAssetEditChange(
  content: RulesetContent,
  assetId: string,
  draft: AssetFormDraft,
): RulesetAssetChangeResult {
  const located = findRulesetAsset(content, assetId);
  if (!located) {
    return { refused: `asset ${assetId} was not found` };
  }
  return {
    change: {
      kind: "asset",
      operation: "edit",
      targetId: assetId,
      parentId: located.collectionId,
      object: mergeDraftOntoAsset(located.asset, draft),
    },
  };
}

/** The remove change for a stored asset. */
export function rulesetAssetRemoveChange(
  content: RulesetContent,
  assetId: string,
): RulesetAssetChangeResult {
  const located = findRulesetAsset(content, assetId);
  if (!located) {
    return { refused: `asset ${assetId} was not found` };
  }
  return {
    change: {
      kind: "asset",
      operation: "remove",
      targetId: assetId,
      parentId: located.collectionId,
    },
  };
}

export interface RulesetAssetSaveOptions {
  snapshot: RulesetSnapshot;
  rulesetId: string;
  /** Refreshes the snapshot after a database refusal, as the module asks. */
  refresh: () => Promise<unknown>;
  /** The asset being edited; absent adds a new asset. */
  existingAssetId?: string;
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
 * The save callback the asset form calls for a ruleset asset, over the
 * shared validate-then-apply machinery (#739).
 */
export function makeRulesetAssetSaveCallback(
  options: RulesetAssetSaveOptions,
): (draft: AssetFormDraft) => Promise<void> {
  return makeRulesetItemSaveCallback<AssetFormDraft>({
    ...options,
    existingItemId: options.existingAssetId,
    buildAdd: rulesetAssetAddChange,
    buildEdit: rulesetAssetEditChange,
  });
}
