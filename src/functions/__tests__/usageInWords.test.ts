import { describe, expect, it } from "vitest";
import {
  assetHolderSentences,
  campaignsUsedInWords,
  charactersUsedInWords,
  isUsed,
  namesInWords,
  usageSentences,
} from "functions/usageInWords";

// Seam under test: the shared usage list's wording. Given the usage
// read's named rows and counted rest, it words the campaigns and the
// characters, and the sentences Delete's refusal shows.

const none = { named: [], others: 0 };

describe("namesInWords", () => {
  it("names rows and counts the rest", () => {
    expect(
      namesInWords(["Saltmere sessions", "Lantern Hill"], 2, "campaign")
    ).toBe("Saltmere sessions, Lantern Hill and 2 other campaigns");
    expect(namesInWords(["Mara"], 1, "character")).toBe(
      "Mara and 1 other character"
    );
    expect(namesInWords([], 1, "campaign")).toBe("1 other campaign");
    expect(namesInWords(["Mara"], 0, "character")).toBe("Mara");
    expect(namesInWords([], 0, "character")).toBeNull();
  });
});

describe("the usage list", () => {
  const usage = {
    campaigns: {
      named: [{ name: "Saltmere sessions" }, { name: "Lantern Hill" }],
      others: 2,
    },
    characters: { named: [{ name: "Mara" }], others: 1 },
  };

  it("words named campaigns plus a count of the others", () => {
    expect(campaignsUsedInWords(usage)).toBe(
      "Saltmere sessions, Lantern Hill and 2 other campaigns"
    );
  });

  it("words named characters plus a count of the others", () => {
    expect(charactersUsedInWords(usage)).toBe("Mara and 1 other character");
  });

  it("says nothing for an empty list", () => {
    expect(
      campaignsUsedInWords({ campaigns: none, characters: none })
    ).toBeNull();
    expect(
      charactersUsedInWords({ campaigns: none, characters: none })
    ).toBeNull();
    expect(isUsed({ campaigns: none, characters: none })).toBe(false);
  });

  it("is used when only unnamed rows are left", () => {
    expect(
      isUsed({ campaigns: { named: [], others: 1 }, characters: none })
    ).toBe(true);
    expect(
      isUsed({ campaigns: none, characters: { named: [], others: 3 } })
    ).toBe(true);
  });

  it("reads each as a sentence, the characters following the campaigns", () => {
    expect(usageSentences(usage)).toEqual([
      "Saltmere sessions, Lantern Hill and 2 other campaigns use this ruleset.",
      "Mara and 1 other character also use it.",
    ]);
  });

  it("agrees the verb with one user and drops 'also' with no campaigns", () => {
    expect(
      usageSentences({
        campaigns: { named: [{ name: "Saltmere sessions" }], others: 0 },
        characters: none,
      })
    ).toEqual(["Saltmere sessions uses this ruleset."]);
    expect(
      usageSentences({
        campaigns: none,
        characters: { named: [{ name: "Mara" }], others: 1 },
      })
    ).toEqual(["Mara and 1 other character use this ruleset."]);
    expect(usageSentences({ campaigns: none, characters: none })).toEqual([]);
  });

  it("names who holds an asset, agreeing the verb with the holders", () => {
    expect(
      assetHolderSentences(
        { campaigns: none, characters: { named: [{ name: "Mara" }], others: 0 } },
        "Hawk"
      )
    ).toEqual(["Mara holds Hawk."]);
    expect(
      assetHolderSentences(
        {
          campaigns: { named: [{ name: "Saltmere sessions" }], others: 0 },
          characters: { named: [{ name: "Mara" }], others: 1 },
        },
        "Hawk"
      )
    ).toEqual([
      "Saltmere sessions holds Hawk.",
      "Mara and 1 other character also hold Hawk.",
    ]);
    expect(
      assetHolderSentences({ campaigns: none, characters: none }, "Hawk")
    ).toEqual([]);
  });
});
