import { describe, expect, it } from "vitest";

import {
  builtInPresetCatalogue,
  isShown,
  parseFilter,
  presetsFor,
  type ContentFilterItem,
} from "functions/contentFilter";

// Seam under test: the pure content filter module (#361). Rule lines of
// the form `[!]type:path-glob [ns.tag=value & ...]` decide, last match
// winning over an implicit include-all first line, whether an asset,
// oracle table or oracle row shows; presetsFor offers the Starforged
// family's built-in presets only where the ruleset's tags exist.
// Fixtures are invented; Datasworn ids and tag namespaces follow
// docs/research/playset-tags.md.

const supernaturalAsset: ContentFilterItem = {
  _id: "asset:invented/path/seer",
  type: "asset",
  tags: { _core: { supernatural: true }, invented: { region: "iron lands" } },
};

const plainAsset: ContentFilterItem = {
  _id: "asset:invented/path/woodcutter",
  type: "asset",
  tags: { invented: { region: "iron lands" } },
};

const technologicalAsset: ContentFilterItem = {
  _id: "asset:invented/path/clocksmith",
  type: "asset",
  tags: { _core: { technological: true } },
};

const deepAsset: ContentFilterItem = {
  _id: "asset:invented/path/deep/down/hole",
  type: "asset",
  tags: {},
};

const oracleTable: ContentFilterItem = {
  _id: "oracle_rollable:invented/tables/weather",
  type: "oracle_rollable",
  tags: {},
};

// Oracle rows carry no `type` and the Sundered Isles namespace, not
// _core, for the same ideas (docs/research/playset-tags.md).
const supernaturalRow: ContentFilterItem = {
  _id: "oracle_rollable.row:invented/tables/persona.11",
  tags: { sundered_isles: { supernatural: true } },
};

const technologicalRow: ContentFilterItem = {
  _id: "oracle_rollable.row:invented/tables/persona.20",
  tags: { sundered_isles: { technological: true } },
};

const plainRow: ContentFilterItem = {
  _id: "oracle_rollable.row:invented/tables/persona.3",
  tags: {},
};

const recommendedStarforgedAsset: ContentFilterItem = {
  _id: "asset:starforged/path/shipwright",
  type: "asset",
  tags: { sundered_isles: { recommended: true } },
};

const unrecommendedStarforgedAsset: ContentFilterItem = {
  _id: "asset:starforged/path/augmented",
  type: "asset",
  tags: {},
};

const sunderedIslesAsset: ContentFilterItem = {
  _id: "asset:sundered_isles/path/necromancer",
  type: "asset",
  tags: {},
};

describe("content filter rules", () => {
  it("shows everything for an empty filter", () => {
    const filter = parseFilter([]);
    expect(filter.errors).toEqual([]);
    expect(isShown(filter, supernaturalAsset)).toBe(true);
    expect(isShown(filter, oracleTable)).toBe(true);
    expect(isShown(filter, supernaturalRow)).toBe(true);
  });

  it("hides only the assets a tag exclusion marks, leaving oracles alone", () => {
    const filter = parseFilter(["!asset:** [_core.supernatural=true]"]);
    expect(isShown(filter, supernaturalAsset)).toBe(false);
    expect(isShown(filter, plainAsset)).toBe(true);
    expect(isShown(filter, oracleTable)).toBe(true);
    // Even a _core-tagged row is untouched: the rule names assets only.
    expect(
      isShown(filter, {
        _id: "oracle_rollable.row:invented/tables/persona.11",
        tags: { _core: { supernatural: true } },
      }),
    ).toBe(true);
  });

  it("lets the last matching line win, in either order", () => {
    const shownAgain = parseFilter([
      "!asset:** [_core.supernatural=true]",
      "asset:** [_core.supernatural=true]",
    ]);
    expect(isShown(shownAgain, supernaturalAsset)).toBe(true);

    const hiddenAgain = parseFilter([
      "asset:** [_core.supernatural=true]",
      "!asset:** [_core.supernatural=true]",
    ]);
    expect(isShown(hiddenAgain, supernaturalAsset)).toBe(false);
  });

  it("requires every & tag condition to match, reading quoted values", () => {
    const filter = parseFilter([
      '!asset:** [_core.supernatural=true & invented.region="iron lands"]',
    ]);
    expect(isShown(filter, supernaturalAsset)).toBe(false);
    // Same region, but not supernatural: the first condition fails.
    expect(isShown(filter, plainAsset)).toBe(true);
    // Supernatural, but a different region: the second condition fails.
    expect(
      isShown(filter, {
        _id: "asset:invented/path/seer",
        type: "asset",
        tags: {
          _core: { supernatural: true },
          invented: { region: "salt marsh" },
        },
      }),
    ).toBe(true);
  });

  it("reads the core namespace as Datasworn writes it, _core", () => {
    const filter = parseFilter(["!asset:** [core.supernatural=true]"]);
    expect(isShown(filter, supernaturalAsset)).toBe(false);
  });

  it("matches `*` within a path segment and `**` across segments", () => {
    const oneSegment = parseFilter(["!asset:invented/*"]);
    expect(isShown(oneSegment, plainAsset)).toBe(true);
    expect(isShown(parseFilter(["!asset:invented/path/*"]), plainAsset)).toBe(
      false,
    );

    const acrossSegments = parseFilter(["!asset:invented/**"]);
    expect(isShown(acrossSegments, deepAsset)).toBe(false);
    expect(isShown(acrossSegments, oracleTable)).toBe(true);
  });

  it("matches every type with the `*` type wildcard", () => {
    const filter = parseFilter(["!*:** [_core.supernatural=true]"]);
    expect(isShown(filter, supernaturalAsset)).toBe(false);
    expect(
      isShown(filter, {
        _id: "oracle_rollable.row:invented/tables/persona.11",
        tags: { _core: { supernatural: true } },
      }),
    ).toBe(false);
    expect(isShown(filter, plainAsset)).toBe(true);
  });

  it("reports a malformed line with its line number and ignores it", () => {
    const filter = parseFilter([
      "asset:**",
      "not a rule",
      "!asset:** [_core.supernatural]",
      "!asset:** [_core.supernatural=true",
    ]);
    expect(filter.errors.map((error) => error.line)).toEqual([2, 3, 4]);
    expect(filter.rules).toHaveLength(1);
    expect(isShown(filter, supernaturalAsset)).toBe(true);
  });

  it("accepts raw lines and a whole filter text as the filter", () => {
    expect(isShown(["!asset:** [_core.supernatural=true]"], supernaturalAsset)).toBe(
      false,
    );
    expect(
      isShown("!asset:** [_core.supernatural=true]\n", supernaturalAsset),
    ).toBe(false);
  });
});

describe("content filter presets", () => {
  it("offers no presets for an untagged ruleset", () => {
    const untagged = {
      _id: "invented",
      assets: { collection: { contents: { asset: plainAsset } } },
      oracles: {},
    };
    expect(presetsFor(untagged)).toEqual([]);
    expect(presetsFor("classic")).toEqual([]);
    expect(presetsFor(undefined)).toEqual([]);
    expect(presetsFor(null)).toEqual([]);
  });

  it("ignores tag declarations with no tagged content behind them", () => {
    // A package may declare _core.supernatural in rules.tags while no
    // asset or row carries it; that alone offers no preset.
    const declaredOnly = {
      _id: "invented",
      rules: {
        tags: { sundered_isles: { supernatural: { $schema: {} } } },
      },
      assets: { collection: { contents: { asset: plainAsset } } },
    };
    expect(presetsFor(declaredOnly)).toEqual([]);
  });

  it("ignores the package's own rules.tags declarations, even true-valued ones", () => {
    // rules.tags declares the tags a package uses; the declarations are
    // not content. A true-valued declaration must not offer the preset
    // its tag names: with the `rules` skip removed, the scanner reads
    // the declaration as marked content and offers the preset, so this
    // case fails without the skip.
    const declaredTrue = {
      _id: "invented",
      rules: { tags: { _core: { supernatural: true } } },
      assets: { collection: { contents: { asset: plainAsset } } },
    };
    expect(presetsFor(declaredTrue)).toEqual([]);
  });

  it("ignores a nested package's rules.tags declarations too (#681 review)", () => {
    // contentFilterPresetSource merges enabled expansions under a
    // synthetic `expansions` key, so an expansion package sits nested
    // in the scanned object. Its own rules.tags declarations are not
    // content either: a true-valued declaration alone must not offer
    // the preset. The skip formerly covered only the depth-0 package,
    // so a nested declaration offered a preset its content lacks.
    const base = {
      _id: "invented",
      assets: { collection: { contents: { asset: plainAsset } } },
    };
    const expansion = {
      _id: "invented-expansion",
      rules: { tags: { sundered_isles: { recommended: true } } },
      assets: { collection: { contents: { asset: plainAsset } } },
    };
    expect(presetsFor({ ...base, expansions: [expansion] })).toEqual([]);
  });

  it("offers the presets whose tags the ruleset's content carries", () => {
    const withModes = {
      _id: "invented",
      assets: {
        collection: {
          contents: { a: supernaturalAsset, b: technologicalAsset },
        },
      },
      oracles: {
        collection: {
          contents: { table: { ...oracleTable, rows: [technologicalRow] } },
        },
      },
    };
    expect(presetsFor(withModes).map((preset) => preset.id)).toEqual([
      "no-supernatural",
      "no-technological",
    ]);

    const withRecommended = {
      _id: "invented",
      assets: {
        collection: { contents: { asset: recommendedStarforgedAsset } },
      },
    };
    expect(presetsFor(withRecommended).map((preset) => preset.id)).toEqual([
      "recommended-for-sundered-isles",
    ]);
  });

  it("offers recommended-for-sundered-isles only where its lines' tag is marked", () => {
    // The preset's lines test sundered_isles.recommended alone (#681):
    // content carrying only starforged.recommended must not offer it,
    // or the preset would be offered where it changes nothing.
    const starforgedRecommendedOnly = {
      _id: "invented",
      assets: {
        collection: {
          contents: {
            asset: {
              _id: "asset:sundered_isles/path/shipwright",
              type: "asset",
              tags: { starforged: { recommended: true } },
            } as ContentFilterItem,
          },
        },
      },
    };
    expect(
      presetsFor(starforgedRecommendedOnly).map((preset) => preset.id),
    ).toEqual([]);
  });

  it("lets supplied untagged content override a known package id", () => {
    // A bare id names a package whose tags are inventoried, but once
    // content is supplied its own tags decide: none marked, no presets.
    expect(
      presetsFor({
        _id: "starforged",
        assets: { collection: { contents: { asset: plainAsset } } },
        oracles: {},
      }),
    ).toEqual([]);
  });

  it("offers every built-in preset for a known Starforged-family id", () => {
    expect(presetsFor("starforged").map((preset) => preset.id)).toEqual([
      "recommended-for-sundered-isles",
      "no-supernatural",
      "no-technological",
    ]);
    expect(presetsFor("sundered_isles").map((preset) => preset.id)).toEqual([
      "recommended-for-sundered-isles",
      "no-supernatural",
      "no-technological",
    ]);
  });

  it("writes preset lines that parse without errors", () => {
    for (const preset of presetsFor("starforged")) {
      expect(parseFilter(preset.lines).errors).toEqual([]);
    }
  });

  it("hides supernatural and technological content in both namespaces", () => {
    const presets = presetsFor("starforged");
    const noSupernatural = presets.find(
      (preset) => preset.id === "no-supernatural",
    );
    const noTechnological = presets.find(
      (preset) => preset.id === "no-technological",
    );
    if (!noSupernatural || !noTechnological) {
      throw new Error("expected the no-supernatural/no-technological presets");
    }

    const supernaturalFilter = parseFilter(noSupernatural.lines);
    expect(isShown(supernaturalFilter, supernaturalAsset)).toBe(false);
    // A tagged oracle table hides too, not only its rows.
    expect(
      isShown(supernaturalFilter, {
        _id: "oracle_rollable:invented/tables/omens",
        type: "oracle_rollable",
        tags: { _core: { supernatural: true } },
      }),
    ).toBe(false);
    expect(isShown(supernaturalFilter, supernaturalRow)).toBe(false);
    expect(isShown(supernaturalFilter, plainAsset)).toBe(true);
    expect(isShown(supernaturalFilter, plainRow)).toBe(true);
    expect(isShown(supernaturalFilter, oracleTable)).toBe(true);

    const technologicalFilter = parseFilter(noTechnological.lines);
    expect(isShown(technologicalFilter, technologicalAsset)).toBe(false);
    expect(isShown(technologicalFilter, technologicalRow)).toBe(false);
    expect(isShown(technologicalFilter, supernaturalAsset)).toBe(true);
  });

  it("keeps only recommended Starforged assets for Sundered Isles", () => {
    const preset = presetsFor("starforged").find(
      (candidate) => candidate.id === "recommended-for-sundered-isles",
    );
    if (!preset) {
      throw new Error("expected the recommended-for-sundered-isles preset");
    }
    const filter = parseFilter(preset.lines);
    expect(isShown(filter, recommendedStarforgedAsset)).toBe(true);
    expect(isShown(filter, unrecommendedStarforgedAsset)).toBe(false);
    // Sundered Isles' own assets and oracles are untouched.
    expect(isShown(filter, sunderedIslesAsset)).toBe(true);
    expect(isShown(filter, oracleTable)).toBe(true);
  });

  it("lets a rule line after a preset override the preset", () => {
    const preset = presetsFor("starforged").find(
      (candidate) => candidate.id === "no-supernatural",
    );
    if (!preset) {
      throw new Error("expected the no-supernatural preset");
    }
    const filter = parseFilter([
      ...preset.lines,
      "asset:** [_core.supernatural=true]",
    ]);
    expect(isShown(filter, supernaturalAsset)).toBe(true);
    // The override names assets only; supernatural rows stay hidden.
    expect(isShown(filter, supernaturalRow)).toBe(false);
  });
});

describe("the built-in preset catalogue", () => {
  it("groups every built-in preset once by its ruleset, with the group names", () => {
    // The catalogue the playset page's Content filters section renders:
    // every built-in ruleset and expansion asked through presetsFor, each
    // preset listed once under the ruleset it belongs to — however many
    // package ids offer it — and every group heading named.
    const { groups, names } = builtInPresetCatalogue();

    expect(
      groups.map(([rulesetId, presets]) => [
        rulesetId,
        presets.map((preset) => preset.id),
      ]),
    ).toEqual([
      ["sundered_isles", ["recommended-for-sundered-isles"]],
      ["starforged", ["no-supernatural", "no-technological"]],
    ]);

    for (const [rulesetId] of groups) {
      expect(names.get(rulesetId)).toBeTruthy();
    }
  });
});
