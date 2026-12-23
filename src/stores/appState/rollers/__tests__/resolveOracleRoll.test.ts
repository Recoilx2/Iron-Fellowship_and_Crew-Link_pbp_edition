import { describe, expect, it } from "vitest";

import type { Datasworn } from "@datasworn-community/core";
import { ROLL_TYPE } from "types/DieRolls.type";
import {
  lookupRollableOracle,
  resolveOracleRoll,
  type OracleDieRoller,
} from "../resolveOracleRoll";
import { contentFilterPredicate } from "stores/rules/helpers/filteredOracles";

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

  it("picks among the shown rows directly, with exactly one dice roll (#673)", async () => {
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/small.1"],
    });
    const expressions: string[] = [];
    const roller: OracleDieRoller = {
      rollExpression: async (expression) => {
        expressions.push(expression);
        return 10;
      },
    };
    const roll = await resolveOracleRoll(smallTable(), roller, {
      ...meta,
      isContentShown,
    });
    expect(expressions).toEqual(["1d50"]);
    expect(roll?.result).toBe("High");
  });

  it("returns the one shown row of a mostly-hidden d100 after exactly one roll (#673)", async () => {
    const table = smallTable({
      rows: [
        {
          _id: "oracle_rollable.row:test/small.hidden",
          roll: { min: 1, max: 99 },
          text: "Hidden",
        },
        {
          _id: "oracle_rollable.row:test/small.only",
          roll: { min: 100, max: 100 },
          text: "Only shown",
        },
      ],
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/small.hidden"],
    });
    const expressions: string[] = [];
    const roller: OracleDieRoller = {
      rollExpression: async (expression) => {
        expressions.push(expression);
        return 1;
      },
    };
    const roll = await resolveOracleRoll(table, roller, {
      ...meta,
      isContentShown,
    });
    expect(expressions).toEqual(["1d1"]);
    expect(roll?.result).toBe("Only shown");
  });

  it("rolls each shared-rolls column once when its rows are mostly hidden (#673)", async () => {
    const shared = smallTable({
      oracle_type: "table_shared_rolls",
      contents: {
        alpha: {
          name: "Alpha",
          dice: "1d100",
          rows: [
            {
              _id: "oracle_rollable.row:test/alpha.hidden",
              roll: { min: 1, max: 99 },
              text: "Hidden alpha",
            },
            {
              _id: "oracle_rollable.row:test/alpha.only",
              roll: { min: 100, max: 100 },
              text: "Shown alpha",
            },
          ],
        },
        zeta: {
          name: "Zeta",
          dice: "1d100",
          rows: [
            {
              _id: "oracle_rollable.row:test/zeta.hidden",
              roll: { min: 1, max: 99 },
              text: "Hidden zeta",
            },
            {
              _id: "oracle_rollable.row:test/zeta.only",
              roll: { min: 100, max: 100 },
              text: "Shown zeta",
            },
          ],
        },
      },
    });
    const isContentShown = contentFilterPredicate({
      lines: [
        "!oracle_rollable.row:test/alpha.hidden",
        "!oracle_rollable.row:test/zeta.hidden",
      ],
    });
    const expressions: string[] = [];
    const roller: OracleDieRoller = {
      rollExpression: async (expression) => {
        expressions.push(expression);
        return 1;
      },
    };
    const roll = await resolveOracleRoll(shared, roller, {
      ...meta,
      isContentShown,
    });
    expect(expressions).toEqual(["1d1", "1d1"]);
    expect(roll?.result).toBe("* Alpha: Shown alpha\n* Zeta: Shown zeta");
  });

  it("keeps shown rows' relative chances when a hidden row lies between them (#673)", async () => {
    // Shown rows cover 10 and 40 outcomes of the d100, the hidden row
    // covers 50: the shown rows keep their 10:40 (1:4) relative chances,
    // so the one filtered roll is 1d50 and only its first 10 outcomes
    // land on the first shown row.
    const table = smallTable({
      rows: [
        {
          _id: "oracle_rollable.row:test/small.first",
          roll: { min: 1, max: 10 },
          text: "First shown",
        },
        {
          _id: "oracle_rollable.row:test/small.hidden",
          roll: { min: 11, max: 60 },
          text: "Hidden",
        },
        {
          _id: "oracle_rollable.row:test/small.last",
          roll: { min: 61, max: 100 },
          text: "Last shown",
        },
      ],
    });
    const isContentShown = contentFilterPredicate({
      lines: ["!oracle_rollable.row:test/small.hidden"],
    });
    const resultFor = async (value: number) =>
      (
        await resolveOracleRoll(
          table,
          {
            rollExpression: async (expression) => {
              expect(expression).toBe("1d50");
              return value;
            },
          },
          { ...meta, isContentShown }
        )
      )?.result;
    await expect(resultFor(1)).resolves.toBe("First shown");
    await expect(resultFor(10)).resolves.toBe("First shown");
    await expect(resultFor(11)).resolves.toBe("Last shown");
    await expect(resultFor(50)).resolves.toBe("Last shown");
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
  it("rolls nothing for an unknown table", () => {
    expect(lookupRollableOracle("oracle_rollable:no/such_table")).toBeUndefined();
  });
});
