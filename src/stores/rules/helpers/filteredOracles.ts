import { Datasworn } from "@datasworn-community/core";
import type { CampaignContentFilter } from "api-calls/campaign/_campaign.type";
import {
  isShown,
  parseFilter,
  type ContentFilterItem,
  type ContentFilterRulesetSource,
  type ParsedContentFilter,
} from "functions/contentFilter";
import { contentFilterLines } from "./filteredAssetCollections";

/**
 * The two oracle maps an oracles list reads: the collections it walks
 * and the rollables it looks rows up in.
 */
export interface FilteredOracleMaps {
  oracleCollectionMap: Record<string, Datasworn.OracleCollection>;
  oracleRollableMap: Record<string, Datasworn.OracleRollable>;
}

function parseCampaignFilter(
  filter: CampaignContentFilter | undefined,
  ruleset?: ContentFilterRulesetSource,
): ParsedContentFilter | undefined {
  const lines = contentFilterLines(filter, ruleset);
  if (lines.length === 0) {
    return undefined;
  }
  const parsed = parseFilter(lines);
  return parsed.rules.length > 0 ? parsed : undefined;
}

/**
 * Whether oracle content shows under a campaign's content filter, as
 * the predicate the roll path takes (#392): a predicate over a table
 * or one of its rows, or undefined when the filter resolves to no
 * lines and changes nothing.
 */
export function contentFilterPredicate(
  filter: CampaignContentFilter | undefined,
  ruleset?: ContentFilterRulesetSource,
): ((item: ContentFilterItem) => boolean) | undefined {
  const parsed = parseCampaignFilter(filter, ruleset);
  if (!parsed) {
    return undefined;
  }
  return (item) => isShown(parsed, item);
}

function hasVisibleContent(collection: Datasworn.OracleCollection): boolean {
  return (
    Object.keys(collection.contents ?? {}).length > 0 ||
    ("collections" in collection &&
      Object.keys(
        (collection as Datasworn.OracleTablesCollection).collections ?? {},
      ).length > 0)
  );
}

function emptyShell(
  collection: Datasworn.OracleCollection,
): Datasworn.OracleCollection {
  return (collection.oracle_type === "tables"
    ? { ...collection, contents: {}, collections: {} }
    : { ...collection, contents: {} }) as Datasworn.OracleCollection;
}

/**
 * The filtered oracle maps an oracles list offers: every collection
 * and rollable of the rules store, with what the campaign's content
 * filter hides removed (#392) — a filtered table is absent, hidden
 * rows are trimmed from the tables that stay, and a table whose rows
 * are all hidden is absent too, on top of the campaign's
 * hidden-oracle list (which the list itself still applies). Id
 * lookups stay unfiltered — the store's own maps are untouched, so a
 * dialog or a roll already in chat still resolves its table by id. A
 * collection that loses everything is kept as an empty shell in the
 * map, so its id still resolves; the list's own visibility rules hide
 * it. With no filter (or one resolving to no lines) the input maps
 * are returned as-is.
 */
export function selectFilteredOracleMaps(
  oracleMaps: FilteredOracleMaps,
  filter: CampaignContentFilter | undefined,
  ruleset?: ContentFilterRulesetSource,
): FilteredOracleMaps {
  const parsed = parseCampaignFilter(filter, ruleset);
  if (!parsed) {
    return oracleMaps;
  }
  const shown = (item: ContentFilterItem) => isShown(parsed, item);

  const filteredRollables = new Map<
    Datasworn.OracleRollable,
    Datasworn.OracleRollable | undefined
  >();
  const filterRollable = (
    rollable: Datasworn.OracleRollable,
  ): Datasworn.OracleRollable | undefined => {
    if (filteredRollables.has(rollable)) {
      return filteredRollables.get(rollable);
    }
    let result: Datasworn.OracleRollable | undefined;
    if (!shown(rollable)) {
      result = undefined;
    } else {
      const shownRows = rollable.rows.filter((row) =>
        shown(row as ContentFilterItem),
      );
      // A row is rollable only with a valid roll range; a table whose
      // shown rows all lack one can never give a result, so it is
      // hidden like a table whose rows are all hidden (#681). A table
      // that never had a rollable row (table_shared_text and kin) is
      // left alone: it was never rollable through this path.
      const hadRollableRows = rollable.rows.some(
        (row) => row.roll && row.roll.max >= row.roll.min,
      );
      const shownRollableRows = shownRows.filter(
        (row) => row.roll && row.roll.max >= row.roll.min,
      );
      if (shownRows.length === 0) {
        result = undefined;
      } else if (hadRollableRows && shownRollableRows.length === 0) {
        result = undefined;
      } else if (shownRows.length === rollable.rows.length) {
        result = rollable;
      } else {
        result = {
          ...rollable,
          rows: shownRows,
        } as Datasworn.OracleRollable;
      }
    }
    filteredRollables.set(rollable, result);
    return result;
  };

  const filteredCollections = new Map<
    Datasworn.OracleCollection,
    Datasworn.OracleCollection
  >();
  const filterCollection = (
    collection: Datasworn.OracleCollection,
  ): Datasworn.OracleCollection => {
    if (filteredCollections.has(collection)) {
      return filteredCollections.get(collection) as Datasworn.OracleCollection;
    }
    let result: Datasworn.OracleCollection;
    if (!shown(collection)) {
      result = emptyShell(collection);
    } else {
      let changed = false;
      const contents: Record<string, Datasworn.OracleRollable> = {};
      for (const [key, table] of Object.entries(collection.contents ?? {})) {
        const filtered = filterRollable(table);
        if (filtered) {
          contents[key] = filtered;
          if (filtered !== table) {
            changed = true;
          }
        } else {
          changed = true;
        }
      }
      const hasCollections =
        collection.oracle_type === "tables" && "collections" in collection;
      const collections: Record<string, Datasworn.OracleCollection> = {};
      if (hasCollections) {
        for (const [key, subCollection] of Object.entries(
          (collection as Datasworn.OracleTablesCollection).collections ?? {},
        )) {
          const filtered = filterCollection(subCollection);
          if (hasVisibleContent(filtered)) {
            collections[key] = filtered;
          }
          if (filtered !== subCollection || !(key in collections)) {
            changed = true;
          }
        }
      }
      result = changed
        ? ({
            ...collection,
            contents,
            ...(hasCollections ? { collections } : {}),
          } as Datasworn.OracleCollection)
        : collection;
    }
    filteredCollections.set(collection, result);
    return result;
  };

  const oracleRollableMap: Record<string, Datasworn.OracleRollable> = {};
  for (const [id, rollable] of Object.entries(oracleMaps.oracleRollableMap)) {
    const filtered = filterRollable(rollable);
    if (filtered) {
      oracleRollableMap[id] = filtered;
    }
  }

  const oracleCollectionMap: Record<string, Datasworn.OracleCollection> = {};
  for (const [id, collection] of Object.entries(
    oracleMaps.oracleCollectionMap,
  )) {
    oracleCollectionMap[id] = filterCollection(collection);
  }

  return { oracleCollectionMap, oracleRollableMap };
}
