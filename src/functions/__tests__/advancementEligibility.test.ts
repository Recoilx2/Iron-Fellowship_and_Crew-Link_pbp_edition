import { describe, expect, it } from "vitest";
import {
  advancementOptions,
  defaultEnabledAbilities,
  isFullyUpgraded,
  unspentExperience,
  type HeldAsset,
} from "functions/advancementEligibility";
import type { AdvancementPath } from "../../../supabase/functions/shared/advancement";

// Invented ids: nothing here comes from a published game.
const single: AdvancementPath = { asset: "a:career/sergeant", from: ["a:career/ratcatcher"], xp: 5 };
const either: AdvancementPath = {
  asset: "a:career/captain",
  from: ["a:career/sergeant", "a:career/scout", "a:career/smuggler"],
  count: 2,
  xp: 8,
};

function held(id: string, extra: Partial<HeldAsset> = {}): HeldAsset {
  return { rowId: `row-${id}`, id, completed: false, fullyUpgraded: true, ...extra };
}

function only(path: AdvancementPath, assets: HeldAsset[], xp: number) {
  return advancementOptions([path], assets, xp)[0];
}

describe("advancementOptions", () => {
  it("is eligible with the asset held, fully upgraded and enough experience", () => {
    const option = only(single, [held("a:career/ratcatcher")], 5);
    expect(option.eligible).toBe(true);
    expect(option.blockers).toEqual([]);
    expect(option.fromRowIds).toEqual(["row-a:career/ratcatcher"]);
    expect(option.fromIds).toEqual(["a:career/ratcatcher"]);
  });

  it("is not eligible with too little experience, and says so", () => {
    const option = only(single, [held("a:career/ratcatcher")], 4);
    expect(option.eligible).toBe(false);
    expect(option.blockers).toEqual(["not-enough-xp"]);
    expect(option.fromRowIds).toEqual([]);
  });

  it("costs nothing to advance on a free path", () => {
    expect(only({ ...single, xp: 0 }, [held("a:career/ratcatcher")], 0).eligible).toBe(true);
  });

  it("needs the asset fully upgraded", () => {
    const option = only(single, [held("a:career/ratcatcher", { fullyUpgraded: false })], 9);
    expect(option.eligible).toBe(false);
    expect(option.blockers).toEqual(["not-upgraded"]);
  });

  it("is not eligible when the target asset is already held, even completed", () => {
    const base = [held("a:career/ratcatcher")];
    expect(only(single, [...base, held("a:career/sergeant")], 9).blockers).toEqual(["already-held"]);
    expect(
      only(single, [...base, held("a:career/sergeant", { completed: true })], 9).blockers,
    ).toEqual(["already-held"]);
  });

  it("does not count a completed asset again", () => {
    const option = only(single, [held("a:career/ratcatcher", { completed: true })], 9);
    expect(option.eligible).toBe(false);
    expect(option.blockers).toEqual(["missing-assets"]);
  });

  it("is not eligible when none of the from assets is held", () => {
    const option = only(single, [held("a:career/scout")], 9);
    expect(option.blockers).toEqual(["missing-assets"]);
    expect(only(single, [], 9).blockers).toEqual(["missing-assets"]);
  });

  it("reports every blocker at once", () => {
    const option = only(single, [held("a:career/sergeant")], 0);
    expect(option.blockers).toEqual(["already-held", "missing-assets", "not-enough-xp"]);
  });

  describe("with a count", () => {
    it("needs that many fully upgraded assets among the from list", () => {
      const one = only(either, [held("a:career/sergeant")], 9);
      expect(one.eligible).toBe(false);
      expect(one.blockers).toEqual(["missing-assets"]);

      const two = only(either, [held("a:career/scout"), held("a:career/smuggler")], 9);
      expect(two.eligible).toBe(true);
    });

    it("marks only as many assets as it needs, in the path's order", () => {
      const option = only(
        either,
        [held("a:career/smuggler"), held("a:career/scout"), held("a:career/sergeant")],
        9,
      );
      expect(option.eligible).toBe(true);
      expect(option.fromIds).toEqual(["a:career/sergeant", "a:career/scout"]);
    });

    it("skips an asset that is not fully upgraded when another can stand in", () => {
      const option = only(
        either,
        [
          held("a:career/sergeant", { fullyUpgraded: false }),
          held("a:career/scout"),
          held("a:career/smuggler"),
        ],
        9,
      );
      expect(option.eligible).toBe(true);
      expect(option.fromIds).toEqual(["a:career/scout", "a:career/smuggler"]);
    });

    it("is blocked as not upgraded when enough are held but too few are ready", () => {
      const option = only(
        either,
        [held("a:career/sergeant"), held("a:career/scout", { fullyUpgraded: false })],
        9,
      );
      expect(option.blockers).toEqual(["not-upgraded"]);
    });

    it("does not count a completed asset toward the count", () => {
      const option = only(
        either,
        [held("a:career/sergeant", { completed: true }), held("a:career/scout")],
        9,
      );
      expect(option.blockers).toEqual(["missing-assets"]);
    });
  });

  it("uses the first row when an asset is held twice", () => {
    const option = only(
      single,
      [held("a:career/ratcatcher", { rowId: "first" }), held("a:career/ratcatcher", { rowId: "second" })],
      5,
    );
    expect(option.fromRowIds).toEqual(["first"]);
  });

  it("answers for every path, in the ruleset's order", () => {
    const options = advancementOptions([either, single], [held("a:career/ratcatcher")], 5);
    expect(options.map((option) => option.path.asset)).toEqual([either.asset, single.asset]);
    expect(options.map((option) => option.eligible)).toEqual([false, true]);
  });

  it("answers nothing for a ruleset with no paths", () => {
    expect(advancementOptions([], [held("a:career/ratcatcher")], 9)).toEqual([]);
  });
});

describe("unspentExperience", () => {
  it("is earned minus spent, never below zero, and zero when absent", () => {
    expect(unspentExperience({ earned: 7, spent: 2 })).toBe(5);
    expect(unspentExperience({ earned: 1, spent: 3 })).toBe(0);
    expect(unspentExperience({ earned: 4 })).toBe(4);
    expect(unspentExperience(undefined)).toBe(0);
  });
});

describe("isFullyUpgraded", () => {
  const abilities = [{ enabled: true }, { enabled: false }, { enabled: false }];

  it("needs every ability on, counting the ones always on", () => {
    expect(isFullyUpgraded(abilities, { 1: true, 2: true })).toBe(true);
    expect(isFullyUpgraded(abilities, { 1: true, 2: false })).toBe(false);
    expect(isFullyUpgraded(abilities, undefined)).toBe(false);
  });
});

describe("defaultEnabledAbilities", () => {
  it("marks the abilities that are always on and no others", () => {
    expect(defaultEnabledAbilities([{ enabled: true }, { enabled: false }])).toEqual({
      0: true,
      1: false,
    });
  });
});
