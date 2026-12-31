import { Datasworn, IdParser } from "@datasworn-community/core";

import { idMap } from "data/idMap";
import { logError } from "functions/errorReference";
import { parseDiceExpression } from "./diceExpressionParser";
import type { ContentFilterItem } from "functions/contentFilter";
import { OracleTableRoll, ROLL_TYPE } from "types/DieRolls.type";

/**
 * The app's oracle resolution, worked out once here and reused by the
 * character-sheet roller (`useRoller` via `rollOracle`) and the chat composer
 * (`chatRolls`): one column at a time, shared rolls across every column
 * sorted by name, extra text cells kept raw. Dice come from an injected
 * roller, so the sheet rolls with its animated dice while chat and tests pin
 * theirs; link stripping stays with each caller, as before.
 */
export interface OracleDieRoller {
  rollExpression(expression: string): Promise<number | undefined>;
}

/**
 * Whether an oracle entry is flagged GM-only (#806): a world random
 * table not shared with its players, flagged once where world tables
 * become oracle entries. Every other oracle is unflagged.
 */
export function isGmsOnlyOracle(
  oracle:
    | Datasworn.OracleCollection
    | Datasworn.OracleRollable
    | undefined,
): boolean {
  return (
    !!oracle && (oracle as { gms_only?: boolean }).gms_only === true
  );
}

export interface OracleRollMeta {
  characterId: string | null;
  uid: string;
  gmsOnly: boolean;
  /**
   * The campaign content filter's verdict (#392), when this roll is
   * made in a campaign with one: the result is picked among the
   * shown rows directly, in one roll, a table with no shown row
   * rolls nothing, and a hidden table rolls nothing. Undefined (no
   * campaign, or an empty filter) leaves every roll as it was. Id
   * lookup stays unfiltered — this only governs what a fresh roll
   * may return, never past rolls.
   */
  isContentShown?: (item: ContentFilterItem) => boolean;
}

/**
 * A legacy id resolves the way the game log roller always has. An id that
 * misses in a loaded tree is a normal miss and rolls nothing quietly; an
 * id read with no tree loaded at all means the reading page never loaded
 * its ruleset (ticket #532, incident #296/#522), so that logs loudly
 * through `logError` -- browser tests fail on it -- and still rolls
 * nothing, so what a player sees does not change.
 */
export function lookupRollableOracle(
  oracleId: string
): Datasworn.OracleRollable | undefined {
  const resolved = idMap[oracleId] ?? oracleId;
  if (IdParser.tree == null && IdParser.datasworn == null) {
    logError(
      `lookupRollableOracle: no ruleset tree loaded; oracle ${resolved} cannot be resolved`
    );
    return undefined;
  }
  try {
    const oracle = IdParser.get(resolved) as Datasworn.OracleRollable;
    if (!oracle || oracle.type !== "oracle_rollable") {
      return undefined;
    }
    return oracle;
  } catch {
    return undefined;
  }
}

interface ShownRow {
  row: Datasworn.OracleRollableRow;
  min: number;
  width: number;
}

/** The shown row holding the outcome at `offset`, and the roll value inside its range. */
function pickShownRow(
  shownRows: ShownRow[],
  offset: number
): { roll: number; result: Datasworn.OracleRollableRow } | undefined {
  let remaining = offset;
  for (const shown of shownRows) {
    if (remaining < shown.width) {
      return { roll: shown.min + remaining, result: shown.row };
    }
    remaining -= shown.width;
  }
  return undefined;
}

/**
 * How many outcomes of `diceCount`d`typeOfDice` land on each sum,
 * indexed by sum minus diceCount (the minimum sum). A row's chances
 * under a non-uniform die are these counts over its range, not its
 * width — 2d6 lands on 2-3 three times in 36, on 9-12 ten times.
 */
function diceOutcomeCounts(diceCount: number, typeOfDice: number): number[] {
  let counts = [1];
  for (let die = 0; die < diceCount; die++) {
    const next = new Array<number>(counts.length + typeOfDice - 1).fill(0);
    for (let sum = 0; sum < counts.length; sum++) {
      for (let face = 0; face < typeOfDice; face++) {
        next[sum + face] += counts[sum];
      }
    }
    counts = next;
  }
  return counts;
}

/** The outcomes `counts` (from `minOutcome` up) gives one shown row. */
function shownRowOutcomeCount(
  shown: ShownRow,
  counts: number[],
  minOutcome: number
): number {
  let total = 0;
  for (let value = shown.min; value < shown.min + shown.width; value++) {
    total += counts[value - minOutcome] ?? 0;
  }
  return total;
}

/**
 * The shown row holding the outcome at `offset` among the shown
 * rows' outcome counts, and its roll value: the actual sum that
 * outcome lands on, so the roll stays inside the row's range.
 */
function pickShownRowByOutcomes(
  shownRows: ShownRow[],
  counts: number[],
  minOutcome: number,
  offset: number
): { roll: number; result: Datasworn.OracleRollableRow } | undefined {
  let remaining = offset;
  for (const shown of shownRows) {
    for (let value = shown.min; value < shown.min + shown.width; value++) {
      const count = counts[value - minOutcome] ?? 0;
      if (remaining < count) {
        return { roll: value, result: shown.row };
      }
      remaining -= count;
    }
  }
  return undefined;
}

async function resolveOracleColumn(
  column: Datasworn.OracleRollable,
  roller: OracleDieRoller,
  isContentShown?: (item: ContentFilterItem) => boolean
): Promise<{ roll: number; result: Datasworn.OracleRollableRow } | undefined> {
  if (isContentShown && !isContentShown(column)) {
    return undefined;
  }
  if (isContentShown) {
    // Pick among the shown rows directly, but only when the filter
    // actually hides a row here (#673 review): re-rolling the table's
    // dice until a shown row lands can mean a hundred animated rolls
    // when one row of a d100 is shown. With nothing hidden the roll
    // below keeps the table's own die and lookup untouched.
    const rollableRows = column.rows.flatMap((row) =>
      row.roll && row.roll.max >= row.roll.min
        ? [{ row, min: row.roll.min, width: row.roll.max - row.roll.min + 1 }]
        : []
    );
    const shownRows = rollableRows.filter((shown) =>
      isContentShown(shown.row as ContentFilterItem)
    );
    if (shownRows.length === 0) {
      return undefined;
    }
    if (shownRows.length < rollableRows.length) {
      const totalWidth = shownRows.reduce(
        (total, shown) => total + shown.width,
        0
      );
      const parsed = parseDiceExpression(column.dice);
      if (parsed && parsed.diceCount === 1) {
        // One uniform die: a single roll over the shown rows' total
        // width picks a row with exactly the shown rows' relative
        // chances, landing back inside that row's own range.
        const rolled = await roller.rollExpression(`1d${totalWidth}`);
        if (rolled === undefined || rolled < 1 || rolled > totalWidth) {
          return undefined;
        }
        return pickShownRow(shownRows, rolled - 1);
      }
      // A non-uniform die (2d6): width is not chance, so count the
      // expression's outcomes per shown row, roll 1d<their sum> once
      // and pick by those counts — the shown rows keep their exact
      // relative chances, in one roll.
      if (parsed) {
        const minOutcome = parsed.diceCount + parsed.modifier;
        const counts = diceOutcomeCounts(
          parsed.diceCount,
          parsed.typeOfDice
        );
        const totalOutcomes = shownRows.reduce(
          (total, shown) =>
            total + shownRowOutcomeCount(shown, counts, minOutcome),
          0
        );
        if (totalOutcomes > 0) {
          const rolled = await roller.rollExpression(`1d${totalOutcomes}`);
          if (
            rolled === undefined ||
            rolled < 1 ||
            rolled > totalOutcomes
          ) {
            return undefined;
          }
          return pickShownRowByOutcomes(
            shownRows,
            counts,
            minOutcome,
            rolled - 1
          );
        }
      }
      // No usable outcome counts (an unparsable expression, or no
      // shown row the dice can land on): roll the table's own dice
      // once. A landing on a shown row stands; a landing on a hidden
      // row is mapped by its place among the outcomes into the shown
      // rows' widths, so the roll still costs one animated roll.
      const roll = await roller.rollExpression(column.dice);
      if (roll === undefined) {
        return undefined;
      }
      const direct = rollableRows.find(
        (candidate) =>
          candidate.min <= roll && roll < candidate.min + candidate.width
      );
      if (!direct) {
        return undefined;
      }
      if (isContentShown(direct.row as ContentFilterItem)) {
        return { roll, result: direct.row };
      }
      const minOutcome = parsed
        ? parsed.diceCount + parsed.modifier
        : Math.min(...rollableRows.map((candidate) => candidate.min));
      const offset =
        (((roll - minOutcome) % totalWidth) + totalWidth) % totalWidth;
      return pickShownRow(shownRows, offset);
    }
  }
  const roll = await roller.rollExpression(column.dice);
  if (roll === undefined) {
    return undefined;
  }
  const result = column.rows.find(
    (row) => row.roll && row.roll.min <= roll && row.roll.max >= roll
  );
  if (!result) {
    return undefined;
  }
  return { roll, result };
}

export async function resolveOracleRoll(
  oracle: Datasworn.OracleCollection | Datasworn.OracleRollable | undefined,
  roller: OracleDieRoller,
  meta: OracleRollMeta
): Promise<OracleTableRoll | undefined> {
  // We cannot roll across multiple tables like this
  if (!oracle || oracle.oracle_type === "tables") {
    return undefined;
  } else if (
    oracle.oracle_type === "table_shared_text" ||
    oracle.oracle_type === "table_shared_text2" ||
    oracle.oracle_type === "table_shared_text3"
  ) {
    return undefined;
  }

  let resultString: string | undefined;
  let rolls: number | number[] | undefined;
  let result2: string | undefined;
  let result3: string | undefined;

  const isContentShown = meta.isContentShown;
  if (isContentShown && !isContentShown(oracle)) {
    return undefined;
  }

  if (oracle.oracle_type === "table_shared_rolls") {
    const tmpRolls: number[] = [];
    const lines: string[] = [];
    const columns = Object.values(oracle.contents ?? {}).sort((left, right) =>
      left.name.localeCompare(right.name)
    );
    if (
      isContentShown &&
      !columns.some(
        (column) =>
          isContentShown(column) &&
          column.rows.some((row) =>
            isContentShown(row as ContentFilterItem),
          ),
      )
    ) {
      return undefined;
    }
    for (const column of columns) {
      // A column the filter hides is marked in the result rather than
      // dropped silently (#681), so the reader sees why it is absent.
      if (isContentShown && !isContentShown(column)) {
        lines.push(`* ${column.name}: hidden by the content filter`);
        continue;
      }
      const rolled = await resolveOracleColumn(
        column,
        roller,
        isContentShown,
      );
      if (rolled) {
        tmpRolls.push(rolled.roll);
        lines.push(`* ${column.name}: ${rolled.result.text}`);
      }
    }
    resultString = lines.join("\n");
    rolls = tmpRolls;
  } else {
    const rolled = await resolveOracleColumn(
      oracle as Datasworn.OracleRollable,
      roller,
      isContentShown,
    );
    if (rolled) {
      rolls = rolled.roll;
      resultString = rolled.result.text;
      if (
        oracle.oracle_type === "table_text2" ||
        oracle.oracle_type === "table_text3"
      ) {
        const columnLabel2 = (
          oracle as Datasworn.OracleTableText2
        ).column_labels.text2;
        const text2 = (
          rolled.result as Datasworn.OracleRollableRowText2
        ).text2;
        const columnLabel3 = (
          oracle as Datasworn.OracleTableText3
        ).column_labels.text3;
        const text3 = (rolled.result as Datasworn.OracleRollableRowText3)
          .text3;
        if (text2) {
          result2 = columnLabel2 ? `${columnLabel2}: ${text2}` : text2;
        }
        if (text3) {
          result3 = columnLabel3 ? `${columnLabel3}: ${text3}` : text3;
        }
      }
    }
  }

  if (resultString === undefined || rolls === undefined) {
    return undefined;
  }
  const roll: OracleTableRoll = {
    type: ROLL_TYPE.ORACLE_TABLE,
    rollLabel: oracle.name,
    timestamp: new Date(),
    characterId: meta.characterId,
    uid: meta.uid,
    // A roll on a GM-only table posts GM-only whatever the roller's
    // share switch says (#806); every other oracle follows it.
    gmsOnly: meta.gmsOnly || isGmsOnlyOracle(oracle),
    roll: rolls,
    result: resultString,
    oracleId: oracle._id,
  };
  if (result2) {
    roll.text2 = result2;
  }
  if (result3) {
    roll.text3 = result3;
  }
  return roll;
}
