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
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "pages/Homebrew/HomebrewEditorPage/OracleSection/Sections/OracleTablesSection/OracleTableFormTypes";
import { checkRanges } from "../../../../supabase/functions/shared/randomTableRanges";
import {
  applyChange,
  type RulesetChange,
  type RulesetChangeObject,
  type RulesetContent,
} from "../../../../supabase/functions/shared/rulesetChanges";

/**
 * The ruleset oracle table adapter (#738): everything a ruleset's creator
 * needs to add, edit and remove an oracle table by hand through the
 * storage-free oracle table form, following the move adapter (#737). It
 * turns a stored Datasworn rollable table into the form's draft (name,
 * dice and rows, each row's roll range carried as its width in faces, the
 * way the form has always shown them), builds the form's choices from the
 * ruleset's own content (its oracle collections, offered only when adding),
 * and turns a saved draft back into a ruleset change (#717): an edit
 * merges the draft onto the stored table, keeping every Datasworn field
 * the form doesn't show; an add builds a complete table whose id sits in
 * the picked collection's namespace, unique within that collection; a
 * remove is a remove change. Every write then goes through the one
 * ruleset change module; the save callback here runs the browser's
 * Datasworn validator and the shared roll-range check over the result
 * before any apply call, and throws the refusal's own words so the form
 * shows them and nothing is saved.
 */

type TableRecord = Record<string, unknown>;

export type RulesetOracleTableChangeResult =
  | { change: RulesetChange }
  | { refused: string };

const DEFAULT_SOURCE: Datasworn.SourceInfo = {
  title: "Homebrew Content",
  authors: [],
  date: "2000-01-01",
  url: "",
  license: License.None,
};

const DEFAULT_DICE = "1d100";

function cloneTableJson<T extends object>(value: T): TableRecord {
  return JSON.parse(JSON.stringify(value)) as TableRecord;
}

/** The oracle collections of a content's oracles section, nested ones included. */
function walkCollections(
  section: unknown,
  visit: (collection: TableRecord) => void,
): void {
  if (!isRecord(section)) return;
  for (const node of Object.values(section)) {
    if (!isRecord(node)) continue;
    visit(node);
    walkCollections(node.collections, visit);
  }
}

/** Every oracle collection in the ruleset, as the collection picker's choices. */
export function listRulesetOracleCollections(
  content: RulesetContent,
): { id: string; label: string }[] {
  const collections: { id: string; label: string }[] = [];
  walkCollections(content.oracles, (collection) => {
    if (
      typeof collection._id === "string" &&
      typeof collection.name === "string" &&
      collection.oracle_type === "tables"
    ) {
      collections.push({ id: collection._id, label: collection.name });
    }
  });
  return collections;
}

function findCollection(
  content: RulesetContent,
  collectionId: string,
): TableRecord | null {
  let found: TableRecord | null = null;
  walkCollections(content.oracles, (collection) => {
    if (!found && collection._id === collectionId) {
      found = collection;
    }
  });
  return found;
}

/** One stored oracle table and the collection holding it, by the table's id. */
export function findRulesetOracleTable(
  content: RulesetContent,
  tableId: string,
): { table: Datasworn.OracleRollableTable; collectionId: string } | null {
  let found: {
    table: Datasworn.OracleRollableTable;
    collectionId: string;
  } | null = null;
  walkCollections(content.oracles, (collection) => {
    if (found) return;
    const contents = isRecord(collection.contents) ? collection.contents : {};
    for (const candidate of Object.values(contents)) {
      if (isRecord(candidate) && candidate._id === tableId) {
        found = {
          table: candidate as unknown as Datasworn.OracleRollableTable,
          collectionId: String(collection._id),
        };
        return;
      }
    }
  });
  return found;
}

/** A stored row's roll range, or null where the table carries none. */
function storedRoll(row: TableRecord): { min: number; max: number } | null {
  const roll = row.roll;
  if (
    isRecord(roll) &&
    typeof roll.min === "number" &&
    typeof roll.max === "number"
  ) {
    return { min: roll.min, max: roll.max };
  }
  return null;
}

/** A stored row's width in die faces; a row with no roll range has none. */
function storedWidth(row: TableRecord): number {
  const roll = storedRoll(row);
  return roll ? roll.max - roll.min + 1 : 0;
}

function storedRowsOf(record: TableRecord): TableRecord[] {
  return Array.isArray(record.rows)
    ? record.rows.filter(isRecord)
    : [];
}

/** Turn a stored Datasworn rollable table into the draft the form edits. */
export function rulesetOracleTableToDraft(
  table: Datasworn.OracleRollableTable,
): OracleTableFormDraft {
  const record = cloneTableJson(table);
  const replaces = Array.isArray(record.replaces)
    ? record.replaces.filter((entry): entry is string => typeof entry === "string")
    : [];
  const showDetails =
    record.oracle_type === "table_text2" || record.oracle_type === "table_text3";

  const base = {
    name: typeof record.name === "string" ? record.name : "",
    description:
      typeof record.description === "string" ? record.description : undefined,
    replacesId: replaces[0],
    dice: typeof record.dice === "string" ? record.dice : undefined,
  };
  if (!showDetails) {
    return {
      ...base,
      showDetails: false,
      columnValues: storedRowsOf(record).map((row) => ({
        rollChance: storedWidth(row),
        result: typeof row.text === "string" ? row.text : "",
      })),
    };
  }
  return {
    ...base,
    showDetails: true,
    columnValues: storedRowsOf(record).map((row) => ({
      rollChance: storedWidth(row),
      result: typeof row.text === "string" ? row.text : "",
      detail: typeof row.text2 === "string" ? row.text2 : undefined,
    })),
  };
}

/**
 * The choices the form offers, built from the ruleset's own content: its
 * oracle collections for the add picker. Tables it may replace are empty:
 * a hand-written table replaces nothing here.
 */
export function buildRulesetOracleTableChoices(
  content: RulesetContent,
): OracleTableFormChoices {
  return {
    tables: {},
    collections: listRulesetOracleCollections(content),
    dice: true,
  };
}

/** The number of faces of a "1dN" die, or null where the dice string is another shape. */
function dieFaces(dice: string): number | null {
  const match = /^1d(\d+)$/.exec(dice.trim());
  if (!match) return null;
  const faces = Number(match[1]);
  return Number.isInteger(faces) && faces > 0 ? faces : null;
}

/** The roll ranges a draft's row widths lay out from 1, in order. */
function draftRanges(
  columnValues: OracleTableFormDraft["columnValues"],
): { low: number; high: number; result: string }[] {
  const ranges: { low: number; high: number; result: string }[] = [];
  let low = 1;
  for (const row of columnValues) {
    const width = row.rollChance ?? 0;
    ranges.push({ low, high: low + width - 1, result: row.result });
    low += width;
  }
  return ranges;
}

/**
 * The refusal for a draft whose roll ranges do not cover its die exactly
 * once, in the shared range check's words (#366), or null where they do.
 */
function rangeProblem(draft: OracleTableFormDraft): string | null {
  const dice = draft.dice ?? DEFAULT_DICE;
  const faces = dieFaces(dice);
  if (faces === null) {
    return `Dice ${dice} is not a single die like 1d100.`;
  }
  const checked = checkRanges({
    dieSize: faces,
    rows: draftRanges(draft.columnValues),
  });
  return "problem" in checked ? checked.problem : null;
}

/** Whether the draft's row widths are the stored rows', in order. */
function widthsUnchanged(
  storedRows: TableRecord[],
  draft: OracleTableFormDraft,
): boolean {
  return (
    draft.columnValues.length === storedRows.length &&
    draft.columnValues.every(
      (row, index) => (row.rollChance ?? 0) === storedWidth(storedRows[index]),
    )
  );
}

/** A fresh row id for an added table's row, in the shipped tables' shape. */
function addedRowId(tableId: string, index: number): string {
  const path = tableId.startsWith("oracle_rollable:")
    ? tableId.slice("oracle_rollable:".length)
    : tableId;
  return `oracle_rollable.row:${path}.${index}`;
}

/**
 * The stored table a saved draft edits: the stored table with the fields
 * the form shows replaced by the draft's, and every other field kept.
 * When the draft's row widths are unchanged (the common save without
 * touching them) the stored rows' roll ranges, ids and unshown columns
 * stand exactly as stored, so per-row tags, attached rolls and a third
 * text column survive an edit.
 */
export function mergeDraftOntoTable(
  stored: Datasworn.OracleRollableTable,
  draft: OracleTableFormDraft,
): RulesetChangeObject {
  const record = cloneTableJson(stored) as TableRecord;
  const tableId = String(record._id);
  record.name = draft.name;

  if (draft.description !== undefined) {
    if (draft.description) {
      record.description = draft.description;
    } else {
      delete record.description;
    }
  }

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

  if (draft.dice !== undefined) {
    record.dice = draft.dice;
  }

  const storedRows = storedRowsOf(record);
  const storedType = String(record.oracle_type);
  const typeChanged =
    (draft.showDetails ? "table_text2" : "table_text") !== storedType &&
    !(draft.showDetails && storedType === "table_text3");

  if (typeChanged) {
    const labels: TableRecord = isRecord(record.column_labels)
      ? { ...record.column_labels }
      : { roll: "Roll", text: "Result" };
    if (draft.showDetails) {
      record.oracle_type = "table_text2";
      labels.text2 =
        typeof labels.text2 === "string" ? labels.text2 : "Details";
    } else {
      record.oracle_type = "table_text";
      delete labels.text2;
      delete labels.text3;
    }
    record.column_labels = labels;
  }

  if (widthsUnchanged(storedRows, draft) && !typeChanged) {
    record.rows = storedRows.map((row, index) => {
      const draftRow = draft.columnValues[index];
      row.text = draftRow.result;
      if (draft.showDetails) {
        const detail = (draftRow as { detail?: string }).detail;
        if (detail !== undefined) {
          row.text2 = detail;
        }
      }
      return row;
    });
    return record;
  }

  if (draft.columnValues.length === storedRows.length) {
    const ranges = draftRanges(draft.columnValues);
    record.rows = storedRows.map((row, index) => {
      const draftRow = draft.columnValues[index];
      row.roll = { min: ranges[index].low, max: ranges[index].high };
      row.text = draftRow.result;
      if (draft.showDetails) {
        row.text2 = (draftRow as { detail?: string }).detail ?? null;
      } else {
        delete row.text2;
        delete row.text3;
      }
      return row;
    });
    return record;
  }

  // The row count changed: rows still standing at each position keep
  // their stored record (id, tags, attached rolls, a third text column)
  // with the draft's range and texts laid over it; only rows past the
  // stored count are built fresh.
  const ranges = draftRanges(draft.columnValues);
  record.rows = draft.columnValues.map((draftRow, index) => {
    const surviving = storedRows[index];
    if (surviving) {
      surviving.roll = { min: ranges[index].low, max: ranges[index].high };
      surviving.text = draftRow.result;
      if (draft.showDetails) {
        surviving.text2 =
          (draftRow as { detail?: string }).detail ?? surviving.text2 ?? null;
      } else {
        delete surviving.text2;
        delete surviving.text3;
      }
      return surviving;
    }
    const row: TableRecord = {
      _id: addedRowId(tableId, index),
      roll: { min: ranges[index].low, max: ranges[index].high },
      text: draftRow.result,
    };
    if (draft.showDetails) {
      row.text2 = (draftRow as { detail?: string }).detail ?? null;
    }
    return row;
  });
  return record;
}

/** The complete new table a saved draft adds, under `tableId`, sourced as its collection is. */
function buildAddedTable(
  draft: OracleTableFormDraft,
  tableId: string,
  source: Datasworn.SourceInfo,
): RulesetChangeObject {
  const record: TableRecord = {
    _id: tableId,
    type: "oracle_rollable",
    name: draft.name,
    oracle_type: draft.showDetails ? "table_text2" : "table_text",
    dice: draft.dice ?? DEFAULT_DICE,
    _source: cloneTableJson(source),
    column_labels: draft.showDetails
      ? { roll: "Roll", text: "Result", text2: "Details" }
      : { roll: "Roll", text: "Result" },
    rows: draftRanges(draft.columnValues).map((range, index) => {
      const row: TableRecord = {
        _id: addedRowId(tableId, index),
        roll: { min: range.low, max: range.high },
        text: range.result,
      };
      if (draft.showDetails) {
        row.text2 =
          (draft.columnValues[index] as { detail?: string }).detail ?? null;
      }
      return row;
    }),
  };
  if (draft.description) {
    record.description = draft.description;
  }
  if (draft.replacesId) {
    record.replaces = [draft.replacesId];
  }
  return record;
}

function collectionSource(collection: TableRecord): Datasworn.SourceInfo {
  return isRecord(collection._source)
    ? (cloneTableJson(collection._source) as unknown as Datasworn.SourceInfo)
    : DEFAULT_SOURCE;
}

/** The add change for a saved draft, in the collection the creator picked. */
export function rulesetOracleTableAddChange(
  content: RulesetContent,
  draft: OracleTableFormDraft,
): RulesetOracleTableChangeResult {
  const problem = rangeProblem(draft);
  if (problem) return { refused: problem };
  if (!draft.oracleCollectionId) {
    return { refused: "Pick an oracle collection for the new table." };
  }
  const collection = findCollection(content, draft.oracleCollectionId);
  if (!collection) {
    return {
      refused: `oracle collection ${draft.oracleCollectionId} was not found`,
    };
  }
  const collectionId = String(collection._id);
  const namespace = collectionId.startsWith("oracle_collection:")
    ? collectionId.slice("oracle_collection:".length)
    : null;
  if (!namespace) {
    return {
      refused: `oracle collection ${collectionId} has no oracle namespace`,
    };
  }
  let slug: string;
  try {
    slug = convertIdPart(draft.name);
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
  const tableId = `oracle_rollable:${namespace}/${candidate}`;
  return {
    change: {
      kind: "oracle-table",
      operation: "add",
      targetId: tableId,
      parentId: collectionId,
      object: buildAddedTable(draft, tableId, collectionSource(collection)),
    },
  };
}

/** The edit change for a saved draft, merged onto the stored table. */
export function rulesetOracleTableEditChange(
  content: RulesetContent,
  tableId: string,
  draft: OracleTableFormDraft,
): RulesetOracleTableChangeResult {
  const located = findRulesetOracleTable(content, tableId);
  if (!located) {
    return { refused: `oracle table ${tableId} was not found` };
  }
  const merged = mergeDraftOntoTable(located.table, draft);
  // The ranges the edit would leave must cover the die exactly once, in
  // the shared range check's words -- a shipped table with a gap or an
  // overlap is refused until its ranges are put right, never saved as
  // it stands. Rows carrying no roll range (a shipped sub-table rolled
  // from its parent) have no ranges to check and stand as stored.
  const mergedRows = storedRowsOf(merged);
  if (
    mergedRows.length > 0 &&
    mergedRows.every((row) => storedRoll(row) !== null)
  ) {
    const dice = draft.dice ?? String(located.table.dice ?? DEFAULT_DICE);
    const faces = dieFaces(dice);
    if (faces === null) {
      return { refused: `Dice ${dice} is not a single die like 1d100.` };
    }
    const checked = checkRanges({
      dieSize: faces,
      rows: mergedRows.map((row) => {
        const roll = storedRoll(row) as { min: number; max: number };
        return {
          low: roll.min,
          high: roll.max,
          result: typeof row.text === "string" ? row.text : "",
        };
      }),
    });
    if ("problem" in checked) {
      return { refused: checked.problem };
    }
  }
  return {
    change: {
      kind: "oracle-table",
      operation: "edit",
      targetId: tableId,
      parentId: located.collectionId,
      object: merged,
    },
  };
}

/** The remove change for a stored oracle table. */
export function rulesetOracleTableRemoveChange(
  content: RulesetContent,
  tableId: string,
): RulesetOracleTableChangeResult {
  const located = findRulesetOracleTable(content, tableId);
  if (!located) {
    return { refused: `oracle table ${tableId} was not found` };
  }
  return {
    change: {
      kind: "oracle-table",
      operation: "remove",
      targetId: tableId,
      parentId: located.collectionId,
    },
  };
}

export interface RulesetOracleTableSaveOptions {
  snapshot: RulesetSnapshot;
  rulesetId: string;
  /** Refreshes the snapshot after a database refusal, as the module asks. */
  refresh: () => Promise<unknown>;
  /** The table being edited; absent adds a new table. */
  existingTableId?: string;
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
 * The save callback the oracle table form calls for a ruleset table. It
 * builds the change (which refuses a gapped table's ranges in the shared
 * range check's words), runs the browser's Datasworn validator over the
 * content the change would leave, and only then applies it through the
 * ruleset change module (#717). A refusal at any step throws its own
 * words, so the form shows them, stays open with what was typed, and
 * nothing is saved.
 */
export function makeRulesetOracleTableSaveCallback(
  options: RulesetOracleTableSaveOptions,
): (draft: OracleTableFormDraft) => Promise<void> {
  const validate =
    options.validate ?? ((content: RulesetContent) => dataswornPackageProblem(content));
  const applyFn = options.applyChangeFn ?? applyThroughChangeModule;
  return async (draft: OracleTableFormDraft) => {
    const built = options.existingTableId
      ? rulesetOracleTableEditChange(
          options.snapshot.content,
          options.existingTableId,
          draft,
        )
      : rulesetOracleTableAddChange(options.snapshot.content, draft);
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
