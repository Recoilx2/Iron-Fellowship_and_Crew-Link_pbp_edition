import { describe, expect, it, vi } from "vitest";
import { classic } from "@datasworn-community/ironsworn-classic";
import { starforged } from "@datasworn-community/starforged";
import { sundered_isles } from "@datasworn-community/sundered-isles";
import { dataswornPackageProblem } from "data/mountedRulesets";
import {
  applyChange,
  type RulesetContent,
} from "../../../../../supabase/functions/shared/rulesetChanges";
import {
  buildRulesetOracleTableChoices,
  makeRulesetOracleTableSaveCallback,
  rulesetOracleTableAddChange,
  rulesetOracleTableEditChange,
  rulesetOracleTableRemoveChange,
  rulesetOracleTableToDraft,
} from "../rulesetOracleTableAdapter";
import type { OracleTableFormDraft } from "pages/Homebrew/HomebrewEditorPage/OracleSection/Sections/OracleTablesSection/OracleTableFormTypes";

// Seam under test (#738): the ruleset oracle table adapter turns a stored
// Datasworn rollable table into the storage-free oracle table form's draft
// and back through a ruleset change, keeping every field the form doesn't
// show. Packages are the real shipped ones: Ironsworn, Starforged, and
// Starforged with Sundered Isles merged in as a copy holding it would stand.

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Every rollable table in a package's oracles section, nested collections included. */
function allTables(content: RulesetContent): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visitCollection = (node: unknown) => {
    const collection = asRecord(node);
    if (!collection) return;
    const contents = asRecord(collection.contents);
    for (const item of Object.values(contents ?? {})) {
      const record = asRecord(item);
      if (
        record &&
        record.type === "oracle_rollable" &&
        String(record.oracle_type).startsWith("table")
      ) {
        found.push(record);
      }
    }
    const collections = asRecord(collection.collections);
    for (const child of Object.values(collections ?? {})) {
      visitCollection(child);
    }
  };
  const oracles = asRecord(content.oracles);
  for (const node of Object.values(oracles ?? {})) {
    visitCollection(node);
  }
  return found;
}

/** Starforged with Sundered Isles' oracle collections merged over it. */
function starforgedWithSundered(): RulesetContent {
  const merged = clone(starforged) as unknown as RulesetContent;
  const extra = clone(sundered_isles) as unknown as RulesetContent;
  const oracles = asRecord(merged.oracles) ?? {};
  const extraOracles = asRecord(extra.oracles) ?? {};
  merged.oracles = { ...extraOracles, ...oracles };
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

describe("ruleset oracle table round trips", () => {
  for (const { name, content } of packages) {
    it(`${name}: saving every table's draft unchanged gives the same table back`, () => {
      const data = content();
      const tables = allTables(data);
      expect(tables.length).toBeGreaterThan(20);
      const types = new Set(tables.map((table) => table.oracle_type));
      expect(types.has("table_text")).toBe(true);

      for (const table of tables) {
        const draft = rulesetOracleTableToDraft(table as never);
        const built = rulesetOracleTableEditChange(
          data,
          String(table._id),
          draft,
        );
        if ("refused" in built) {
          throw new Error(
            `${name}: ${String(table._id)} refused: ${built.refused}`,
          );
        }
        expect(built.change.object).toEqual(table);
      }
    });
  }

  it("edits the shown fields and keeps the unshown ones", () => {
    const data = clone(starforged) as unknown as RulesetContent;
    const factionType = allTables(data).find(
      (table) => table._id === "oracle_rollable:starforged/faction/type",
    );
    if (!factionType) throw new Error("Faction Type not found in Starforged");
    expect(factionType.oracle_type).toBe("table_text2");
    const draft: OracleTableFormDraft = {
      ...rulesetOracleTableToDraft(factionType as never),
      columnValues: (
        rulesetOracleTableToDraft(factionType as never).columnValues as {
          rollChance: number;
          result: string;
          detail?: string;
        }[]
      ).map((row, index) =>
        index === 0 ? { ...row, result: "Dominion, changed" } : row,
      ),
    };
    const built = rulesetOracleTableEditChange(
      data,
      "oracle_rollable:starforged/faction/type",
      draft,
    );
    if ("refused" in built) throw new Error(built.refused);
    const object = built.change.object ?? {};
    const rows = object.rows as Record<string, unknown>[];
    expect(rows[0].text).toBe("Dominion, changed");
    // The details column, per-row tags and attached rolls are fields the
    // form doesn't show as such: they stand exactly as stored.
    const storedRows = factionType.rows as Record<string, unknown>[];
    expect(rows[0].text2).toEqual(storedRows[0].text2);
    expect(rows[0].tags).toEqual(storedRows[0].tags);
    expect(rows[0].oracle_rolls).toEqual(storedRows[0].oracle_rolls);
    expect(object._source).toEqual(factionType._source);
    expect(object._id).toBe(factionType._id);
    expect(object.dice).toBe(factionType.dice);
    expect(object.column_labels).toEqual(factionType.column_labels);
  });
});

describe("adding an oracle table by hand", () => {
  const harbourRumours = (): OracleTableFormDraft => ({
    name: "Harbour Rumours",
    dice: "1d100",
    showDetails: false,
    oracleCollectionId: "oracle_collection:classic/settlement",
    columnValues: [
      { rollChance: 25, result: "A ship is overdue" },
      { rollChance: 25, result: "The lighthouse is dark" },
      { rollChance: 25, result: "Smugglers use the cove" },
      { rollChance: 25, result: "A storm is coming" },
    ],
  });

  it("builds a complete table in the collection's namespace that passes the Datasworn validator", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetOracleTableAddChange(data, harbourRumours());
    if ("refused" in built) throw new Error(built.refused);
    expect(built.change.targetId).toBe(
      "oracle_rollable:classic/settlement/harbour_rumours",
    );
    expect(built.change.parentId).toBe("oracle_collection:classic/settlement");

    const applied = applyChange(
      { content: data, settings: {} },
      built.change,
      (changed) => dataswornPackageProblem(changed),
    );
    if ("refused" in applied) throw new Error(applied.refused);
    const added = allTables(applied.content).find(
      (table) => table._id === "oracle_rollable:classic/settlement/harbour_rumours",
    );
    expect(added).toBeTruthy();
    expect(added?.name).toBe("Harbour Rumours");
    expect(added?.dice).toBe("1d100");
  });

  it("makes the id unique within the collection when the name is taken", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const draft: OracleTableFormDraft = {
      name: "Action",
      dice: "1d100",
      showDetails: false,
      oracleCollectionId: "oracle_collection:classic/action_and_theme",
      columnValues: [{ rollChance: 100, result: "Scheme" }],
    };
    const first = rulesetOracleTableAddChange(data, draft);
    if ("refused" in first) throw new Error(first.refused);
    expect(first.change.targetId).toBe(
      "oracle_rollable:classic/action_and_theme/action_2",
    );
  });

  it("refuses an add with no collection picked", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const draft = harbourRumours();
    delete draft.oracleCollectionId;
    const built = rulesetOracleTableAddChange(data, draft);
    expect(built).toEqual({ refused: expect.stringContaining("collection") });
  });

  it("refuses a table whose roll ranges leave a gap, in the range check's words", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetOracleTableAddChange(data, {
      ...harbourRumours(),
      columnValues: [
        { rollChance: 50, result: "A ship is overdue" },
        { rollChance: 25, result: "The lighthouse is dark" },
      ],
    });
    expect(built).toEqual({
      refused: "Gap in ranges: no row covers 76-100.",
    });
  });

  it("refuses an edit that only changes the die into a gap", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const action = allTables(data).find(
      (table) =>
        table._id === "oracle_rollable:classic/action_and_theme/action",
    );
    if (!action) throw new Error("Action not found in Ironsworn");
    const draft = rulesetOracleTableToDraft(action as never);
    const built = rulesetOracleTableEditChange(
      data,
      String(action._id),
      { ...draft, dice: "1d20" },
    );
    expect(built).toEqual({
      refused: expect.stringContaining("runs past the die size 20"),
    });
  });

  it("refuses an edit that reworks the ranges into a gap", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const action = allTables(data).find(
      (table) =>
        table._id === "oracle_rollable:classic/action_and_theme/action",
    );
    if (!action) throw new Error("Action not found in Ironsworn");
    const draft = rulesetOracleTableToDraft(action as never);
    const built = rulesetOracleTableEditChange(
      data,
      String(action._id),
      {
        ...draft,
        columnValues: [{ rollChance: 50, result: "Scheme" }],
      },
    );
    expect(built).toEqual({
      refused: expect.stringContaining("Gap in ranges"),
    });
  });
});

describe("removing an oracle table by hand", () => {
  it("builds a remove change naming the table and its collection", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetOracleTableRemoveChange(
      data,
      "oracle_rollable:classic/action_and_theme/action",
    );
    if ("refused" in built) throw new Error(built.refused);
    expect(built.change).toEqual({
      kind: "oracle-table",
      operation: "remove",
      targetId: "oracle_rollable:classic/action_and_theme/action",
      parentId: "oracle_collection:classic/action_and_theme",
    });
  });

  it("keeps a surviving row's unshown fields when a row is added", () => {
    const data = clone(starforged) as unknown as RulesetContent;
    const factionType = allTables(data).find(
      (table) => table._id === "oracle_rollable:starforged/faction/type",
    );
    if (!factionType) throw new Error("Faction Type not found in Starforged");
    const storedRows = factionType.rows as Record<string, unknown>[];
    const draft = rulesetOracleTableToDraft(factionType as never);
    const wider: OracleTableFormDraft = {
      ...draft,
      dice: "1d110",
      columnValues: [
        ...(draft.columnValues as { rollChance: number; result: string; detail?: string }[]),
        { rollChance: 10, result: "A new row" },
      ],
    };
    const built = rulesetOracleTableEditChange(
      data,
      "oracle_rollable:starforged/faction/type",
      wider,
    );
    if ("refused" in built) throw new Error(built.refused);
    const rows = (built.change.object?.rows ?? []) as Record<string, unknown>[];
    expect(rows).toHaveLength(storedRows.length + 1);
    // The first row survives with its stored id, tags and attached rolls.
    expect(rows[0]._id).toBe(storedRows[0]._id);
    expect(rows[0].tags).toEqual(storedRows[0].tags);
    expect(rows[0].oracle_rolls).toEqual(storedRows[0].oracle_rolls);
    expect(rows[rows.length - 1].text).toBe("A new row");
  });
});

describe("choices from the ruleset", () => {
  it("builds the ruleset's oracle collections and no replaceable tables", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const choices = buildRulesetOracleTableChoices(data);
    expect(choices.tables).toEqual({});
    expect(
      choices.collections?.some(
        (collection) =>
          collection.id === "oracle_collection:classic/action_and_theme",
      ),
    ).toBe(true);
    expect(
      choices.collections?.some(
        (collection) => collection.id === "oracle_collection:classic/settlement",
      ),
    ).toBe(true);
  });
});

describe("the save callback", () => {
  it("refuses a gapped table in words and makes no apply call", async () => {
    const data = clone(classic) as unknown as RulesetContent;
    const applyChangeFn = vi.fn(async () => {
      throw new Error("apply must not be called");
    });
    const save = makeRulesetOracleTableSaveCallback({
      snapshot: { content: data, settings: {}, updatedAt: "2026-01-01" },
      rulesetId: "ruleset-1",
      refresh: async () => {},
      applyChangeFn: applyChangeFn as never,
    });
    await expect(
      save({
        name: "Harbour Rumours",
        dice: "1d100",
        showDetails: false,
        oracleCollectionId: "oracle_collection:classic/settlement",
        columnValues: [{ rollChance: 50, result: "A ship is overdue" }],
      }),
    ).rejects.toThrow("Gap in ranges: no row covers 51-100.");
    expect(applyChangeFn).not.toHaveBeenCalled();
  });

  it("returns the validator's words and makes no apply call when the validator rejects", async () => {
    const data = clone(classic) as unknown as RulesetContent;
    const applyChangeFn = vi.fn(async () => {
      throw new Error("apply must not be called");
    });
    const save = makeRulesetOracleTableSaveCallback({
      snapshot: { content: data, settings: {}, updatedAt: "2026-01-01" },
      rulesetId: "ruleset-1",
      refresh: async () => {},
      existingTableId: "oracle_rollable:classic/action_and_theme/action",
      applyChangeFn: applyChangeFn as never,
      validate: () => "name is shorter than the minimum length 1",
    });
    const action = allTables(data).find(
      (table) =>
        table._id === "oracle_rollable:classic/action_and_theme/action",
    );
    if (!action) throw new Error("Action not found in Ironsworn");
    await expect(
      save(rulesetOracleTableToDraft(action as never)),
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
    const save = makeRulesetOracleTableSaveCallback({
      snapshot: { content: data, settings: {}, updatedAt: "2026-01-01" },
      rulesetId: "ruleset-1",
      refresh: async () => {},
      applyChangeFn: applyChangeFn as never,
      onApplied,
    });
    await save({
      name: "Harbour Rumours",
      dice: "1d100",
      showDetails: false,
      oracleCollectionId: "oracle_collection:classic/settlement",
      columnValues: [{ rollChance: 100, result: "A ship is overdue" }],
    });
    expect(applyChangeFn).toHaveBeenCalledTimes(1);
    expect(onApplied).toHaveBeenCalledWith(nextSnapshot);
  });
});
