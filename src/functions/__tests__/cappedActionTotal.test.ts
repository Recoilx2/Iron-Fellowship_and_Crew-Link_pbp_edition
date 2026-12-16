import { describe, expect, it } from "vitest";

import type { RulesetSettingsSource } from "config/rulesetSettings";
import { cappedActionTotal } from "../cappedActionTotal";

// The one capped action total (#525): an action die (zeroed when matched
// negative momentum cancelled it) plus modifier and adds, capped at the
// ruleset's `actionTotalCap` -- 10 by default, 12 here. Expected values are
// known-good literals.
const cap12: RulesetSettingsSource = {
  settings: { actionTotalCap: 12 },
};

describe("cappedActionTotal", () => {
  it("sums action, modifier and adds below the default cap", () => {
    expect(cappedActionTotal({ action: 4, modifier: 2, adds: 1 })).toEqual({
      rawTotal: 7,
      total: 7,
      actionTotalCap: 10,
    });
    expect(cappedActionTotal({ action: 3 })).toEqual({
      rawTotal: 3,
      total: 3,
      actionTotalCap: 10,
    });
  });

  it("caps the total at the default cap when no ruleset is passed", () => {
    expect(
      cappedActionTotal({ action: 6, modifier: 5, adds: 4 })
    ).toEqual({
      rawTotal: 15,
      total: 10,
      actionTotalCap: 10,
    });
  });

  it("caps the total at a cap-12 ruleset's actionTotalCap", () => {
    expect(
      cappedActionTotal({ action: 6, modifier: 5, adds: 4 }, cap12)
    ).toEqual({
      rawTotal: 15,
      total: 12,
      actionTotalCap: 12,
    });
    expect(cappedActionTotal({ action: 8, modifier: 4 }, cap12)).toEqual({
      rawTotal: 12,
      total: 12,
      actionTotalCap: 12,
    });
  });

  it("zeroes the action die when matched negative momentum cancelled it", () => {
    expect(
      cappedActionTotal(
        { action: 6, modifier: 5, matchedNegativeMomentum: true },
        cap12
      )
    ).toEqual({
      rawTotal: 5,
      total: 5,
      actionTotalCap: 12,
    });
  });
});
