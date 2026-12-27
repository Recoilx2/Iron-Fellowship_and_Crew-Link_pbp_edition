import { describe, expect, it, vi } from "vitest";
import { HomebrewOracleTableDocument } from "api-calls/homebrew/oracles/tables/_homebrewOracleTable.type";
import {
  buildHomebrewOracleTableChoices,
  draftToHomebrewOracleTable,
  homebrewOracleTableToDraft,
  makeHomebrewOracleTableSaveCallback,
} from "../homebrewOracleTableAdapter";
import type { OracleTableFormDraft } from "../OracleTableFormTypes";

const HOMEBREW_ID = "collection-1";
const PARENT_ID = "oracle-collection-1";

describe("homebrewOracleTableToDraft", () => {
  it("converts a simple table to a draft", () => {
    const table: HomebrewOracleTableDocument = {
      collectionId: HOMEBREW_ID,
      oracleCollectionId: PARENT_ID,
      label: "Weather",
      description: "What is it like out?",
      replaces: "oracle_rollable:classic/weather",
      columnLabels: { roll: "Roll", result: "Result" },
      rows: [
        { chance: 60, result: "Clear" },
        { chance: 40, result: "Stormy" },
      ],
    };
    expect(homebrewOracleTableToDraft(table)).toEqual({
      name: "Weather",
      description: "What is it like out?",
      replacesId: "oracle_rollable:classic/weather",
      showDetails: false,
      columnValues: [
        { rollChance: 60, result: "Clear" },
        { rollChance: 40, result: "Stormy" },
      ],
    });
  });

  it("converts a table with a details column to a draft", () => {
    const table: HomebrewOracleTableDocument = {
      collectionId: HOMEBREW_ID,
      oracleCollectionId: PARENT_ID,
      label: "Weather",
      replaces: null,
      columnLabels: { roll: "Roll", result: "Result", detail: "Details" },
      rows: [
        { chance: 50, result: "Clear", detail: "Not a cloud" },
        { chance: 50, result: "Stormy" },
      ],
    };
    expect(homebrewOracleTableToDraft(table)).toEqual({
      name: "Weather",
      description: undefined,
      replacesId: undefined,
      showDetails: true,
      columnValues: [
        { rollChance: 50, result: "Clear", detail: "Not a cloud" },
        { rollChance: 50, result: "Stormy", detail: undefined },
      ],
    });
  });
});

describe("draftToHomebrewOracleTable", () => {
  it("builds the record a simple table is stored as today", () => {
    const draft: OracleTableFormDraft = {
      name: "Weather",
      showDetails: false,
      columnValues: [
        { rollChance: 60, result: "Clear" },
        { rollChance: 40, result: "Stormy" },
      ],
    };
    expect(draftToHomebrewOracleTable(draft, HOMEBREW_ID, PARENT_ID)).toEqual({
      collectionId: HOMEBREW_ID,
      oracleCollectionId: PARENT_ID,
      label: "Weather",
      columnLabels: { roll: "Roll", result: "Result" },
      rows: [
        { chance: 60, result: "Clear" },
        { chance: 40, result: "Stormy" },
      ],
      replaces: null,
    });
  });

  it("builds the record with description, replaces and details", () => {
    const draft: OracleTableFormDraft = {
      name: "Weather",
      description: "What is it like out?",
      replacesId: "oracle_rollable:classic/weather",
      showDetails: true,
      columnValues: [
        { rollChance: 50, result: "Clear", detail: "Not a cloud" },
        { rollChance: 50, result: "Stormy", detail: "" },
      ],
    };
    const record = draftToHomebrewOracleTable(draft, HOMEBREW_ID, PARENT_ID);
    expect(record).toEqual({
      collectionId: HOMEBREW_ID,
      oracleCollectionId: PARENT_ID,
      label: "Weather",
      description: "What is it like out?",
      columnLabels: { roll: "Roll", result: "Result", detail: "Details" },
      rows: [
        { chance: 50, result: "Clear", detail: "Not a cloud" },
        { chance: 50, result: "Stormy" },
      ],
      replaces: "oracle_rollable:classic/weather",
    });
    expect(record.rows[1]).not.toHaveProperty("detail");
  });

  it("drops stray details when the details column is off", () => {
    const draft = {
      name: "Weather",
      showDetails: false,
      columnValues: [{ rollChance: 100, result: "Clear", detail: "Stale" }],
    } as unknown as OracleTableFormDraft;
    const record = draftToHomebrewOracleTable(draft, HOMEBREW_ID, PARENT_ID);
    expect(record.rows).toEqual([{ chance: 100, result: "Clear" }]);
    expect(record.columnLabels).toEqual({ roll: "Roll", result: "Result" });
  });
});

describe("makeHomebrewOracleTableSaveCallback", () => {
  const draft: OracleTableFormDraft = {
    name: "Weather",
    showDetails: false,
    columnValues: [{ rollChance: 100, result: "Clear" }],
  };
  const record = {
    collectionId: HOMEBREW_ID,
    oracleCollectionId: PARENT_ID,
    label: "Weather",
    columnLabels: { roll: "Roll", result: "Result" },
    rows: [{ chance: 100, result: "Clear" }],
    replaces: null,
  };

  it("calls createTable with the same record as today's form for a new table", async () => {
    const createTable = vi.fn(async () => {});
    const updateTable = vi.fn(async () => {});
    const save = makeHomebrewOracleTableSaveCallback({
      createTable,
      updateTable,
      homebrewId: HOMEBREW_ID,
      parentCollectionId: PARENT_ID,
    });
    await save(draft);
    expect(createTable).toHaveBeenCalledWith(record);
    expect(updateTable).not.toHaveBeenCalled();
  });

  it("calls updateTable with the same record as today's form for an existing table", async () => {
    const createTable = vi.fn(async () => {});
    const updateTable = vi.fn(async () => {});
    const save = makeHomebrewOracleTableSaveCallback({
      createTable,
      updateTable,
      homebrewId: HOMEBREW_ID,
      parentCollectionId: PARENT_ID,
      existingTableId: "table-1",
    });
    await save(draft);
    expect(updateTable).toHaveBeenCalledWith("table-1", record);
    expect(createTable).not.toHaveBeenCalled();
  });

  it("propagates a rejection from the store action", async () => {
    const createTable = vi.fn(async () => {
      throw new Error("Permission denied");
    });
    const save = makeHomebrewOracleTableSaveCallback({
      createTable,
      updateTable: vi.fn(async () => {}),
      homebrewId: HOMEBREW_ID,
      parentCollectionId: PARENT_ID,
    });
    await expect(save(draft)).rejects.toThrow("Permission denied");
  });
});

describe("buildHomebrewOracleTableChoices", () => {
  it("offers the tables that have not been replaced", () => {
    const rules = {
      oracleMaps: {
        nonReplacedOracleTableRollableMap: {
          "oracle_rollable:classic/weather": {
            _id: "oracle_rollable:classic/weather",
            name: "Weather",
          },
        },
      },
    };
    expect(buildHomebrewOracleTableChoices(rules as never).tables).toEqual({
      "oracle_rollable:classic/weather": {
        _id: "oracle_rollable:classic/weather",
        name: "Weather",
      },
    });
  });

  it("offers an empty list where the host has none", () => {
    const rules = {
      oracleMaps: { nonReplacedOracleTableRollableMap: {} },
    };
    expect(buildHomebrewOracleTableChoices(rules as never).tables).toEqual({});
  });
});
