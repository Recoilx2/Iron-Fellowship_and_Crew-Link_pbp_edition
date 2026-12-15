import { describe, expect, it } from "vitest";
import { askTheOracleIdsFor } from "../useSystemOracle";
import { AskTheOracle } from "config/system.config";

const CLASSIC_LIKELY = "move.oracle_rollable:classic/fate/ask_the_oracle.likely";
const STARFORGED_LIKELY =
  "move.oracle_rollable:starforged/fate/ask_the_oracle.likely";

// No current-ruleset reader is registered in this file, so the no-argument
// call reads as "no ruleset loaded yet".
describe("askTheOracleIdsFor", () => {
  it("reads the shipped ids for the ruleset it is given", () => {
    expect(askTheOracleIdsFor({ id: "starforged" })[AskTheOracle.Likely]).toBe(
      STARFORGED_LIKELY,
    );
    expect(askTheOracleIdsFor({ id: "classic" })[AskTheOracle.Likely]).toBe(
      CLASSIC_LIKELY,
    );
  });

  it("falls back to the Ironsworn ids before any ruleset loads", () => {
    expect(askTheOracleIdsFor()[AskTheOracle.Likely]).toBe(CLASSIC_LIKELY);
    expect(askTheOracleIdsFor({})[AskTheOracle.Likely]).toBe(CLASSIC_LIKELY);
  });
});
