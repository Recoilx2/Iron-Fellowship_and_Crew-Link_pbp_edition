import { describe, expect, it } from "vitest";
import {
  campaignsInWords,
  rulesetUsageSentence,
} from "functions/rulesetUsageWords";

// Seam under test: the usage notice's wording (#728). Given the campaign
// count it reads the one-campaign and N-campaign sentences and says
// nothing for none; given the creator's campaigns by name it lists them
// and counts the rest.

describe("rulesetUsageSentence", () => {
  it("reads the one-campaign sentence", () => {
    expect(rulesetUsageSentence(1)).toBe(
      "1 campaign uses this ruleset; changes apply to it"
    );
  });

  it("reads the N-campaign sentence", () => {
    expect(rulesetUsageSentence(3)).toBe(
      "3 campaigns use this ruleset; changes apply to them"
    );
  });

  it("says nothing for none", () => {
    expect(rulesetUsageSentence(0)).toBeNull();
  });
});

describe("campaignsInWords", () => {
  it("names campaigns and counts the rest", () => {
    expect(campaignsInWords(["Saltmere sessions", "Lantern Hill"], 2)).toBe(
      "Saltmere sessions, Lantern Hill and 2 other campaigns"
    );
    expect(campaignsInWords(["Saltmere sessions"], 2)).toBe(
      "Saltmere sessions and 2 other campaigns"
    );
    expect(campaignsInWords([], 1)).toBe("1 other campaign");
    expect(campaignsInWords(["Saltmere sessions"], 0)).toBe(
      "Saltmere sessions"
    );
    expect(campaignsInWords([], 0)).toBeNull();
  });
});
