import { afterEach, describe, expect, it } from "vitest";

import { extractStatRollContents, convertRollToClipboard } from "./clipboardFormatter";
import { ROLL_RESULT, ROLL_TYPE, type StatRoll } from "types/DieRolls.type";
import {
  registerCurrentRulesetReader,
  type RulesetSettingsSource,
} from "config/rulesetSettings";

// Seam under test: the copied roll text for a stat roll (`extractStatRollContents`
// and the clipboard conversion built on it). The copied total is capped at the
// ruleset's `actionTotalCap` setting -- 12 for a cap-12 ruleset, 10 by default --
// the current ruleset's cap by default, the one `scoreStatRoll` scores with.
describe("copied stat roll text", () => {
  const cap12: RulesetSettingsSource = {
    settings: { actionTotalCap: 12 },
  };

  function roll(
    action: number,
    modifier: number,
    matchedNegativeMomentum = false,
  ): StatRoll {
    return {
      type: ROLL_TYPE.STAT,
      action,
      modifier,
      matchedNegativeMomentum,
      challenge1: 3,
      challenge2: 8,
      result: ROLL_RESULT.HIT,
      rollLabel: "Edge",
      timestamp: new Date(),
      characterId: "character-1",
      uid: "player-1",
      gmsOnly: false,
    };
  }

  afterEach(() => {
    registerCurrentRulesetReader(() => undefined);
  });

  it("reports a total of 12 under a cap-12 ruleset instead of capping at 10", () => {
    expect(extractStatRollContents(roll(8, 4), cap12).actionContents).toBe(
      "8 + 4 = 12",
    );
  });

  it("caps at 12 (Max) above a cap-12 ruleset's cap", () => {
    expect(extractStatRollContents(roll(9, 4), cap12).actionContents).toBe(
      "9 + 4 = 12 (Max)",
    );
  });

  it("still caps at the default 10 when no ruleset is passed", () => {
    expect(extractStatRollContents(roll(8, 4)).actionContents).toBe(
      "8 + 4 = 10 (Max)",
    );
  });

  it("reads the cap from the current ruleset when none is passed", () => {
    registerCurrentRulesetReader(() => cap12);

    expect(extractStatRollContents(roll(8, 4)).actionContents).toBe(
      "8 + 4 = 12",
    );
  });

  it("excludes a momentum-cancelled action die from the copied total", () => {
    const cancelled = roll(6, 5, true);

    expect(extractStatRollContents(cancelled).actionContents).toBe("0 + 5 = 5");
    const copied = convertRollToClipboard(cancelled);
    expect(copied?.plain).toContain("Action: 0 + 5 = 5");
    expect(copied?.rich).toContain("Action: </em>0 + 5 = 5");
    // With no modifier/adds the copied action is the scored total alone.
    expect(extractStatRollContents(roll(6, 0, true)).actionContents).toBe("0");
  });

  it("copies the cap-12 total in both clipboard formats", () => {
    const copied = convertRollToClipboard(roll(8, 4), cap12);

    expect(copied?.plain).toContain("Action: 8 + 4 = 12");
    expect(copied?.rich).toContain("Action: </em>8 + 4 = 12");
  });
});
