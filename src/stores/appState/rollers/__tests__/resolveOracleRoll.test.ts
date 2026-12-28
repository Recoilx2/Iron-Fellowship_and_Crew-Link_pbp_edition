import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IdParser, type Datasworn } from "@datasworn-community/core";
import { classic } from "@datasworn-community/ironsworn-classic";
import { ROLL_TYPE } from "types/DieRolls.type";
import {
  lookupRollableOracle,
  resolveOracleRoll,
  type OracleDieRoller,
} from "../resolveOracleRoll";
import { contentFilterPredicate } from "stores/rules/helpers/filteredOracles";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock("functions/errorReference", () => ({ logError }));

// The app's oracle resolution, worked out once here and reused by the
// character-sheet roller and the chat composer: one column at a time, shared
// rolls across every column, extra text cells kept raw for the caller to
// strip. Dice come from an injected roller, so these tests pin the rules with
// known-good literals, never real dice.

function rollerFor(values: Record<string, number | undefined>) {
  const roller: OracleDieRoller = {
    rollExpression: async (expression) => values[expression],
  };
  return roller;
}

/** A roller whose dice land in sequence, as re-rolls do. */
function sequenceRoller(values: Array<number | undefined>) {
  let index = 0;
  const roller: OracleDieRoller = {
    rollExpression: async () => values[index++],
  };
  return roller;
}

/** A roller that records every expression it is asked to roll. */
function countingRoller(values: Record<string, number | undefined>) {
  const calls: string[] = [];
  const roller: OracleDieRoller = {
    rollExpression: async (expression) => {
      calls.push(expression);
      return values[expression];
    },
  };
  return { roller, calls };
}

function smallTable(
  overrides: Record<string, unknown> = {}
): Datasworn.OracleRollable {
  return {
    _id: "oracle_rollable:test/small",
    type: "oracle_rollable",
    name: "Small Table",
    oracle_type: "table_text",
    dice: "1d100",
    rows: [
      {
        _id: "oracle_rollable.row:test/small.1",
        roll: { min: 1, max: 50 },
        text: "Low",
      },
      {
        _id: "oracle_rollable.row:test/small.2",
        roll: { min: 51, max: 100 },
        text: "High",
      },
    ],
    ...overrides,
  } as unknown as Datasworn.OracleRollable;
}

const meta = { characterId: "character-1", uid: "player-1", gmsOnly: false };

describe("resolveOracleRoll", () => {
  it("rolls a single table in the app's oracle roll shape", () => {
    return resolveOracleRoll(
      smallTable(),
      rollerFor({ "1d100": 73 }),
      meta
    ).then((roll) => {
      expect(roll).toMatchObject({
        type: ROLL_TYPE.ORACLE_TABLE,
        rollLabel: "Small Table",
        oracleId: "oracle_rollable:test/small",
        roll: 73,
        result: "High",
        characterId: "character-1",
        uid: "player-1",
        gmsOnly: false,
      });
    });
  });

  it("rolls nothing when the dice give nothing", () => {
    return resolveOracleRoll(
      smallTable(),
      rollerFor({ "1d100": undefined }),
      meta
    ).then((roll) => {
      expect(roll).toBeUndefined();
    });
  });

  it("rolls nothing for a collection of tables", () => {
    const collection = smallTable({ oracle_type: "tables" });
    return resolveOracleRoll(collection, rollerFor({}), meta).then((roll) => {
      expect(roll).toBeUndefined();
    });
  });

  it("rolls nothing for a shared-results table", () => {
    const shared = smallTable({ oracle_type: "table_shared_text" });
    return resolveOracleRoll(shared, rollerFor({}), meta).then((roll) => {
      expect(roll).toBeUndefined();
    });
  });

  it("rolls every column of a shared-rolls table, sorted by name", () => {
    const shared = smallTable({
      oracle_type: "table_shared_rolls",
      contents: {
        zeta: {
          name: "Zeta",
          dice: "1d10",
          rows: [
            {
              _id: "oracle_rollable.row:test/zeta.1",
              roll: { min: 1, max: 10 },
              text: "Zed",
            },
          ],
        },
        alpha: {
          name: "Alpha",
          dice: "1d6",
          rows: [
            {
              _id: "oracle_rollable.row:test/alpha.1",
              roll: { min: 1, max: 6 },
              text: "Aye",
            },
          ],
        },
      },
    });
    return resolveOracleRoll(
      shared,
      rollerFor({ "1d10": 4, "1d6": 2 }),
      meta
    ).then((roll) => {
      expect(roll?.roll).toEqual([2, 4]);
      expect(roll?.result).toBe("* Alpha: Aye\n* Zeta: Zed");
    });
  });

  it("picks among the shown rows with one roll when a row is hidden (#392, #673)", () => {
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/small.1"],
    });
    const { roller, calls } = countingRoller({ "1d50": 23 });
    return resolveOracleRoll(smallTable(), roller, {
      ...meta,
      isContentShown,
    }).then((roll) => {
      expect(calls).toEqual(["1d50"]);
      expect(roll?.roll).toBe(73);
      expect(roll?.result).toBe("High");
    });
  });

  it("returns the only shown row of a d100 after exactly one dice roll (#673)", () => {
    const table = smallTable({
      rows: [
        {
          _id: "oracle_rollable.row:test/small.1",
          roll: { min: 1, max: 99 },
          text: "Hidden",
        },
        {
          _id: "oracle_rollable.row:test/small.2",
          roll: { min: 100, max: 100 },
          text: "Shown",
        },
      ],
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/small.1"],
    });
    const { roller, calls } = countingRoller({ "1d1": 1 });
    return resolveOracleRoll(table, roller, {
      ...meta,
      isContentShown,
    }).then((roll) => {
      expect(calls).toEqual(["1d1"]);
      expect(roll?.roll).toBe(100);
      expect(roll?.result).toBe("Shown");
    });
  });

  it("rolls each column of a shared-rolls table once when rows are filtered (#673)", () => {
    const shared = smallTable({
      oracle_type: "table_shared_rolls",
      contents: {
        zeta: {
          name: "Zeta",
          dice: "1d100",
          rows: [
            {
              _id: "oracle_rollable.row:test/zeta.1",
              roll: { min: 1, max: 50 },
              text: "Hidden Zed",
            },
            {
              _id: "oracle_rollable.row:test/zeta.2",
              roll: { min: 51, max: 100 },
              text: "Shown Zed",
            },
          ],
        },
        alpha: {
          name: "Alpha",
          dice: "1d100",
          rows: [
            {
              _id: "oracle_rollable.row:test/alpha.1",
              roll: { min: 1, max: 99 },
              text: "Hidden Aye",
            },
            {
              _id: "oracle_rollable.row:test/alpha.2",
              roll: { min: 100, max: 100 },
              text: "Shown Aye",
            },
          ],
        },
      },
    });
    const isContentShown = contentFilterPredicate({
      lines: [
        "!oracle_rollable.row:test/alpha.1",
        "!oracle_rollable.row:test/zeta.1",
      ],
    });
    const { roller, calls } = countingRoller({ "1d1": 1, "1d50": 23 });
    return resolveOracleRoll(shared, roller, {
      ...meta,
      isContentShown,
    }).then((roll) => {
      expect(calls).toEqual(["1d1", "1d50"]);
      expect(roll?.roll).toEqual([100, 73]);
      expect(roll?.result).toBe("* Alpha: Shown Aye\n* Zeta: Shown Zed");
    });
  });

  it("marks a hidden column in a shared-rolls result (#681)", () => {
    const shared = smallTable({
      oracle_type: "table_shared_rolls",
      contents: {
        given: {
          _id: "oracle_rollable:test/given",
          type: "oracle_rollable",
          name: "Given",
          dice: "1d6",
          rows: [
            {
              _id: "oracle_rollable.row:test/given.1",
              roll: { min: 1, max: 6 },
              text: "Aye",
            },
          ],
        },
        callsign: {
          _id: "oracle_rollable:test/callsign",
          type: "oracle_rollable",
          name: "Callsign",
          dice: "1d6",
          rows: [
            {
              _id: "oracle_rollable.row:test/callsign.1",
              roll: { min: 1, max: 6 },
              text: "Zed",
            },
          ],
        },
      },
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable:test/callsign"],
    });
    return resolveOracleRoll(
      shared,
      rollerFor({ "1d6": 2 }),
      { ...meta, isContentShown }
    ).then((roll) => {
      expect(roll?.result).toBe(
        "* Callsign: hidden by the content filter\n* Given: Aye"
      );
    });
  });

  it("keeps the shown rows' relative chances when rows are filtered (#673)", async () => {
    const table = smallTable({
      rows: [
        {
          _id: "oracle_rollable.row:test/small.1",
          roll: { min: 1, max: 10 },
          text: "Narrow",
        },
        {
          _id: "oracle_rollable.row:test/small.2",
          roll: { min: 11, max: 30 },
          text: "Hidden",
        },
        {
          _id: "oracle_rollable.row:test/small.3",
          roll: { min: 31, max: 60 },
          text: "Wide",
        },
      ],
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/small.2"],
    });
    // The shown rows weigh 10 and 30, so one 1d40 spreads 1-10 over
    // Narrow and 11-40 over Wide, each landing back in its own range.
    const cases: Array<[number, number, string]> = [
      [1, 1, "Narrow"],
      [10, 10, "Narrow"],
      [11, 31, "Wide"],
      [40, 60, "Wide"],
    ];
    for (const [rolled, expectedRoll, expectedResult] of cases) {
      const { roller, calls } = countingRoller({ "1d40": rolled });
      const roll = await resolveOracleRoll(table, roller, {
        ...meta,
        isContentShown,
      });
      expect(calls).toEqual(["1d40"]);
      expect(roll?.roll).toBe(expectedRoll);
      expect(roll?.result).toBe(expectedResult);
    }
  });

  it("keeps the table's own die when a filter hides nothing in it (#673 review)", async () => {
    // Gapped rows: a weighted pick over the shown widths would roll
    // 1d20 here, but nothing is hidden, so the roll must stay on the
    // table's own 1d100 and land by the rolled value.
    const table = smallTable({
      rows: [
        {
          _id: "oracle_rollable.row:test/small.1",
          roll: { min: 1, max: 10 },
          text: "Low",
        },
        {
          _id: "oracle_rollable.row:test/small.2",
          roll: { min: 21, max: 30 },
          text: "High",
        },
      ],
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/other.1"],
    });
    const { roller, calls } = countingRoller({ "1d100": 25 });
    const roll = await resolveOracleRoll(table, roller, {
      ...meta,
      isContentShown,
    });
    expect(calls).toEqual(["1d100"]);
    expect(roll?.roll).toBe(25);
    expect(roll?.result).toBe("High");
  });

  it("keeps a non-uniform die untouched when a filter hides nothing (#673 review)", async () => {
    const table = smallTable({
      dice: "2d6",
      rows: [
        {
          _id: "oracle_rollable.row:test/small.1",
          roll: { min: 2, max: 6 },
          text: "Low",
        },
        {
          _id: "oracle_rollable.row:test/small.2",
          roll: { min: 7, max: 12 },
          text: "High",
        },
      ],
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/other.1"],
    });
    const { roller, calls } = countingRoller({ "2d6": 7 });
    const roll = await resolveOracleRoll(table, roller, {
      ...meta,
      isContentShown,
    });
    expect(calls).toEqual(["2d6"]);
    expect(roll?.roll).toBe(7);
    expect(roll?.result).toBe("High");
  });

  it("keeps a non-uniform die's shown rows at their outcome chances when rows are filtered (#673 review)", async () => {
    const table = smallTable({
      dice: "2d6",
      rows: [
        {
          _id: "oracle_rollable.row:test/small.1",
          roll: { min: 2, max: 3 },
          text: "Shown low",
        },
        {
          _id: "oracle_rollable.row:test/small.2",
          roll: { min: 4, max: 8 },
          text: "Hidden",
        },
        {
          _id: "oracle_rollable.row:test/small.3",
          roll: { min: 9, max: 12 },
          text: "Shown high",
        },
      ],
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/small.2"],
    });
    // 2d6 outcomes per row: 2-3 holds 1+2=3 of 36, 9-12 holds
    // 4+3+2+1=10, so conditioned on a shown row the chances are
    // 3/13 and 10/13. One 1d13 picks by those counts: 1-3 land in
    // Shown low (on an outcome that row can actually roll), 4-13 in
    // Shown high.
    const cases: Array<[number, number, string]> = [
      [1, 2, "Shown low"],
      [3, 3, "Shown low"],
      [4, 9, "Shown high"],
      [13, 12, "Shown high"],
    ];
    for (const [rolled, expectedRoll, expectedResult] of cases) {
      const { roller, calls } = countingRoller({ "1d13": rolled });
      const roll = await resolveOracleRoll(table, roller, {
        ...meta,
        isContentShown,
      });
      expect(calls).toEqual(["1d13"]);
      expect(roll?.roll).toBe(expectedRoll);
      expect(roll?.result).toBe(expectedResult);
    }
  });

  it("rolls nothing when every row is hidden (#392)", () => {
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/**"],
    });
    return resolveOracleRoll(
      smallTable(),
      sequenceRoller([10, 73]),
      { ...meta, isContentShown }
    ).then((roll) => {
      expect(roll).toBeUndefined();
    });
  });

  it("rolls nothing for a table the filter hides (#392)", () => {
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable:test/small"],
    });
    return resolveOracleRoll(
      smallTable(),
      sequenceRoller([73]),
      { ...meta, isContentShown }
    ).then((roll) => {
      expect(roll).toBeUndefined();
    });
  });

  it("keeps extra text cells on the roll", () => {
    const actionTheme = smallTable({
      oracle_type: "table_text2",
      column_labels: { text: "Action", text2: "Theme" },
      rows: [
        {
          _id: "oracle_rollable.row:test/action-theme.1",
          roll: { min: 1, max: 100 },
          text: "Strike",
          text2: "Ruin",
        },
      ],
    });
    return resolveOracleRoll(
      actionTheme,
      rollerFor({ "1d100": 12 }),
      meta
    ).then((roll) => {
      expect(roll?.result).toBe("Strike");
      expect(roll?.text2).toBe("Theme: Ruin");
    });
  });
});

describe("lookupRollableOracle", () => {
  beforeEach(() => {
    logError.mockClear();
    IdParser.tree = { [classic._id]: classic };
  });

  afterEach(() => {
    IdParser.tree = {};
    IdParser.datasworn = null;
  });

  it("rolls nothing for an unknown table, without logging", () => {
    // A known table resolves against the loaded tree, so the unknown one
    // below is a miss in a consulted tree, not a missing tree.
    expect(
      lookupRollableOracle("oracle_rollable:classic/action_and_theme/action"),
    ).toBeDefined();
    expect(lookupRollableOracle("oracle_rollable:no/such_table")).toBeUndefined();
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs through logError and rolls nothing when no ruleset tree is loaded", () => {
    IdParser.tree = null;
    IdParser.datasworn = null;
    expect(
      lookupRollableOracle("oracle_rollable:classic/action_and_theme/action"),
    ).toBeUndefined();
    expect(logError).toHaveBeenCalledOnce();
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining(
        "oracle_rollable:classic/action_and_theme/action"
      )
    );
  });
});
