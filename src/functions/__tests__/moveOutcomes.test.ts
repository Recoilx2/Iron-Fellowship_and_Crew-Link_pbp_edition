import { describe, expect, it } from "vitest";
import { Datasworn } from "@datasworn-community/core";
import {
  getMatchedMoveOutcomes,
  getMoveOutcomeText,
  getMoveOutcomes,
  moveOutcomeKeyFor,
} from "functions/moveOutcomes";
import { ROLL_RESULT } from "types/DieRolls.type";

/**
 * The outcome text a move carries (spec #1389, task 1). Every fixture here
 * is invented content: a rulebook's own wording is not what the picker is
 * about, and a test that reads a shipped move's text would break every time
 * a ruleset rewords it.
 */

interface FixtureOutcome {
  _id: string;
  text: string;
}

/** A stored move, shaped as a ruleset's content holds it. */
function moveWithOutcomes(
  outcomes: Record<string, FixtureOutcome> | null,
): Datasworn.Move {
  return {
    _id: "move:fog/adventure/read_the_fog",
    type: "move",
    name: "Read the Fog",
    text: "When you read the fog, roll +wits.",
    roll_type: "action_roll",
    trigger: { text: "", conditions: [] },
    allow_momentum_burn: true,
    outcomes,
  } as unknown as Datasworn.Move;
}

function outcome(text: string, key: string): FixtureOutcome {
  return { _id: `move.outcome:fog/adventure/read_the_fog.${key}`, text };
}

const readTheFog = moveWithOutcomes({
  strong_hit: outcome("You read the fog clean and true.", "strong_hit"),
  weak_hit: outcome("You read the fog, but it costs you.", "weak_hit"),
  miss: outcome("The fog reads you instead.", "miss"),
});

describe("moveOutcomeKeyFor", () => {
  it("names the outcome each scored result matched", () => {
    expect(moveOutcomeKeyFor(ROLL_RESULT.HIT)).toBe("strong_hit");
    expect(moveOutcomeKeyFor(ROLL_RESULT.WEAK_HIT)).toBe("weak_hit");
    expect(moveOutcomeKeyFor(ROLL_RESULT.MISS)).toBe("miss");
  });
});

describe("getMoveOutcomeText", () => {
  it("reads the text of one outcome", () => {
    expect(getMoveOutcomeText(readTheFog, "weak_hit")).toBe(
      "You read the fog, but it costs you.",
    );
  });

  it("trims text a hand editor left with spaces around it", () => {
    const padded = moveWithOutcomes({
      strong_hit: outcome("  You read it.  ", "strong_hit"),
    });
    expect(getMoveOutcomeText(padded, "strong_hit")).toBe("You read it.");
  });

  it("has nothing for a move that rolls nothing", () => {
    expect(getMoveOutcomeText(moveWithOutcomes(null), "strong_hit")).toBe(
      undefined,
    );
    expect(getMoveOutcomeText(undefined, "strong_hit")).toBe(undefined);
  });

  it("has nothing for an outcome whose text is still empty", () => {
    const blank = moveWithOutcomes({ miss: outcome("   ", "miss") });
    expect(getMoveOutcomeText(blank, "miss")).toBe(undefined);
  });

  it("has nothing for a key the move does not carry", () => {
    expect(getMoveOutcomeText(readTheFog, "match")).toBe(undefined);
  });
});

describe("getMoveOutcomes", () => {
  it("lists the strong hit, weak hit and miss text, in that order", () => {
    expect(getMoveOutcomes(readTheFog)).toEqual([
      {
        key: "strong_hit",
        label: "Strong Hit",
        markdown: "You read the fog clean and true.",
      },
      {
        key: "weak_hit",
        label: "Weak Hit",
        markdown: "You read the fog, but it costs you.",
      },
      { key: "miss", label: "Miss", markdown: "The fog reads you instead." },
    ]);
  });

  it("adds the match text last when the ruleset writes one", () => {
    const withMatch = {
      ...(readTheFog as unknown as Record<string, unknown>),
      outcomes: {
        ...(readTheFog.outcomes as unknown as Record<string, FixtureOutcome>),
        match: outcome("A match: the fog twists.", "match"),
      },
    } as unknown as Datasworn.Move;

    expect(getMoveOutcomes(withMatch).map((entry) => entry.key)).toEqual([
      "strong_hit",
      "weak_hit",
      "miss",
      "match",
    ]);
    expect(getMoveOutcomes(withMatch)[3].label).toBe("Match");
  });

  it("leaves out outcomes with no text, so a blank move shows nothing", () => {
    expect(getMoveOutcomes(moveWithOutcomes(null))).toEqual([]);
    expect(
      getMoveOutcomes(
        moveWithOutcomes({
          strong_hit: outcome("", "strong_hit"),
          weak_hit: outcome("Costs you.", "weak_hit"),
          miss: outcome("", "miss"),
        }),
      ).map((entry) => entry.key),
    ).toEqual(["weak_hit"]);
  });
});

describe("getMatchedMoveOutcomes", () => {
  it.each([
    [ROLL_RESULT.HIT, "You read the fog clean and true."],
    [ROLL_RESULT.WEAK_HIT, "You read the fog, but it costs you."],
    [ROLL_RESULT.MISS, "The fog reads you instead."],
  ])("shows only the outcome a %s matched", (result, text) => {
    expect(getMatchedMoveOutcomes(readTheFog, result)).toEqual([
      expect.objectContaining({ markdown: text }),
    ]);
  });

  it("adds the match text when the challenge dice matched and the move has it", () => {
    const withMatch = {
      ...(readTheFog as unknown as Record<string, unknown>),
      outcomes: {
        ...(readTheFog.outcomes as unknown as Record<string, FixtureOutcome>),
        match: outcome("A match: the fog twists.", "match"),
      },
    } as unknown as Datasworn.Move;

    expect(
      getMatchedMoveOutcomes(withMatch, ROLL_RESULT.WEAK_HIT, true).map(
        (entry) => entry.key,
      ),
    ).toEqual(["weak_hit", "match"]);
  });

  it("keeps to the matched outcome when a match has no text of its own", () => {
    expect(
      getMatchedMoveOutcomes(readTheFog, ROLL_RESULT.MISS, true).map(
        (entry) => entry.key,
      ),
    ).toEqual(["miss"]);
  });

  it("has nothing for a move with no outcome text, or no move at all", () => {
    expect(getMatchedMoveOutcomes(moveWithOutcomes(null), ROLL_RESULT.HIT)).toEqual(
      [],
    );
    expect(getMatchedMoveOutcomes(undefined, ROLL_RESULT.HIT)).toEqual([]);
  });
});
