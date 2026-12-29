import { Datasworn } from "@datasworn-community/core";
import {
  apply as applyThroughChangeModule,
  type RulesetChangeOutcome,
  type RulesetSnapshot,
} from "api-calls/rulesets/rulesetChangeModule";
import { dataswornPackageProblem } from "data/mountedRulesets";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { isRecord } from "functions/isRecord";
import { License } from "types/Datasworn";
import {
  applyChange,
  type RulesetChange,
  type RulesetContent,
} from "../../../../supabase/functions/shared/rulesetChanges";

/**
 * The machinery every ruleset item adapter (#737 moves, #738 oracle
 * tables, #739 assets) shares: walking a content section's nested
 * collections, finding a collection or the item it holds, the source a
 * hand-written item is filed under, allocating a fresh item id in a
 * collection's namespace, and the save callback that validates a draft
 * through the ruleset change module before any apply call. Each
 * adapter keeps only what is specific to its item kind.
 */

export type RulesetAdapterRecord = Record<string, unknown>;

export const DEFAULT_RULESET_ITEM_SOURCE: Datasworn.SourceInfo = {
  title: "Homebrew Content",
  authors: [],
  date: "2000-01-01",
  url: "",
  license: License.None,
};

export function cloneRulesetJson<T extends object>(
  value: T,
): RulesetAdapterRecord {
  return JSON.parse(JSON.stringify(value)) as RulesetAdapterRecord;
}

/** Every collection node of a section, nested ones included, in walk order. */
export function walkRulesetCollections(
  section: unknown,
  visit: (collection: RulesetAdapterRecord) => void,
): void {
  if (!isRecord(section)) return;
  for (const node of Object.values(section)) {
    if (!isRecord(node)) continue;
    visit(node);
    walkRulesetCollections(node.collections, visit);
  }
}

/** Every collection of a section as picker choices, where `keep` lets it pass. */
export function listRulesetCollections(
  section: unknown,
  keep?: (collection: RulesetAdapterRecord) => boolean,
): { id: string; label: string }[] {
  const collections: { id: string; label: string }[] = [];
  walkRulesetCollections(section, (collection) => {
    if (
      typeof collection._id === "string" &&
      typeof collection.name === "string" &&
      (!keep || keep(collection))
    ) {
      collections.push({ id: collection._id, label: collection.name });
    }
  });
  return collections;
}

/** The collection with this id anywhere in a section, nested ones included. */
export function findRulesetCollection(
  section: unknown,
  collectionId: string,
): RulesetAdapterRecord | null {
  let found: RulesetAdapterRecord | null = null;
  walkRulesetCollections(section, (collection) => {
    if (!found && collection._id === collectionId) {
      found = collection;
    }
  });
  return found;
}

/** One stored item record and the collection holding it, by the item's id. */
export function findRulesetItem(
  section: unknown,
  itemId: string,
): { record: RulesetAdapterRecord; collectionId: string } | null {
  let found: { record: RulesetAdapterRecord; collectionId: string } | null =
    null;
  walkRulesetCollections(section, (collection) => {
    if (found) return;
    const contents = isRecord(collection.contents) ? collection.contents : {};
    for (const candidate of Object.values(contents)) {
      if (isRecord(candidate) && candidate._id === itemId) {
        found = { record: candidate, collectionId: String(collection._id) };
        return;
      }
    }
  });
  return found;
}

/** The source a hand-written item is filed under: its collection's, or the default. */
export function rulesetCollectionSource(
  collection: RulesetAdapterRecord,
): Datasworn.SourceInfo {
  return isRecord(collection._source)
    ? (cloneRulesetJson(collection._source) as unknown as Datasworn.SourceInfo)
    : DEFAULT_RULESET_ITEM_SOURCE;
}

export type AllocatedRulesetItemId =
  | { targetId: string; parentId: string }
  | { refused: string };

/**
 * A fresh item id in a collection's namespace, unique within the
 * collection: the label's slug, suffixed _2, _3, ... while the
 * collection already holds that last segment. `idPrefix` is the item
 * kind's own ("move:", "asset:", ...); `namespacePrefix` its
 * collection kind's ("move_category:", "asset_collection:", ...). The
 * nouns word the refusals the way each kind's adapter always has.
 */
export function allocateRulesetItemId(options: {
  collection: RulesetAdapterRecord;
  label: string;
  idPrefix: string;
  namespacePrefix: string;
  parentNoun: string;
  objectNoun: string;
}): AllocatedRulesetItemId {
  const { collection, label, idPrefix, namespacePrefix, parentNoun, objectNoun } =
    options;
  const collectionId = String(collection._id);
  const namespace = collectionId.startsWith(namespacePrefix)
    ? collectionId.slice(namespacePrefix.length)
    : null;
  if (!namespace) {
    return {
      refused: `${parentNoun} ${collectionId} has no ${objectNoun} namespace`,
    };
  }
  let slug: string;
  try {
    slug = convertIdPart(label);
  } catch (e) {
    return { refused: e instanceof Error ? e.message : String(e) };
  }
  const contents = isRecord(collection.contents) ? collection.contents : {};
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
  return { targetId: `${idPrefix}${namespace}/${candidate}`, parentId: collectionId };
}

export interface RulesetItemSaveOptions<Draft> {
  snapshot: RulesetSnapshot;
  rulesetId: string;
  /** Refreshes the snapshot after a database refusal, as the module asks. */
  refresh: () => Promise<unknown>;
  /** The item being edited; absent adds a new item. */
  existingItemId?: string;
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
  /** Builds the add change for a saved draft, or its refusal. */
  buildAdd: (
    content: RulesetContent,
    draft: Draft,
  ) => { change: RulesetChange } | { refused: string };
  /** Builds the edit change for a saved draft, or its refusal. */
  buildEdit: (
    content: RulesetContent,
    itemId: string,
    draft: Draft,
  ) => { change: RulesetChange } | { refused: string };
}

/**
 * The save callback a hand-edit form calls for a ruleset item: build
 * the change, run the browser's Datasworn validator over the content
 * the change would leave, and only then apply it through the ruleset
 * change module (#717). A refusal at any step throws its own words, so
 * the form shows them, stays open with what was typed, and nothing is
 * saved.
 */
export function makeRulesetItemSaveCallback<Draft>(
  options: RulesetItemSaveOptions<Draft>,
): (draft: Draft) => Promise<void> {
  const validate =
    options.validate ??
    ((content: RulesetContent) => dataswornPackageProblem(content));
  const applyFn = options.applyChangeFn ?? applyThroughChangeModule;
  return async (draft: Draft) => {
    const built = options.existingItemId
      ? options.buildEdit(options.snapshot.content, options.existingItemId, draft)
      : options.buildAdd(options.snapshot.content, draft);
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
