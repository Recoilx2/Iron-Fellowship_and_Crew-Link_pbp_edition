import { describe, expect, it } from "vitest";
import { Datasworn } from "@datasworn-community/core";

import {
  contentFilterPresetSource,
  selectFilteredAssetCollectionMap,
} from "../helpers/filteredAssetCollections";
import { parseAssetsIntoMaps } from "../helpers/parseAssetsIntoMaps";

// Seam under test: the rules store's filtered asset selector (#374). A
// campaign's content filter (a preset id and/or rule lines) hides
// matching assets from picker lists, while the unfiltered asset map
// behind id lookups still returns them for sheets that already hold
// them. Fixtures are invented; ids and tag namespaces follow
// docs/research/playset-tags.md.

const supernaturalAsset = {
  _id: "asset:invented/path/seer",
  name: "Seer",
  type: "asset",
  tags: { _core: { supernatural: true } },
} as unknown as Datasworn.Asset;

const plainAsset = {
  _id: "asset:invented/path/woodcutter",
  name: "Woodcutter",
  type: "asset",
  tags: { invented: { region: "iron lands" } },
} as unknown as Datasworn.Asset;

const pathCollection = {
  _id: "asset_collection:invented/path",
  name: "Path Assets",
  type: "asset_collection",
  // Real Datasworn packages key contents by short id, not by the
  // asset's full _id (the change module's fixtures do the same).
  contents: {
    seer: supernaturalAsset,
    woodcutter: plainAsset,
  },
} as unknown as Datasworn.AssetCollection;

const assetCollectionMap = {
  [pathCollection._id]: pathCollection,
};

// The maps the store actually holds, built the way the store builds
// them, so the id lookup below is the production assetMap a sheet
// reads — not a fixture copy.
const { assetMap } = parseAssetsIntoMaps(assetCollectionMap, {});

function listedAssetIds(
  map: Record<string, Datasworn.AssetCollection>,
): string[] {
  return Object.values(map).flatMap((collection) =>
    Object.values(collection.contents ?? {}).map((asset) => asset._id),
  );
}

describe("filtered asset selector (#374)", () => {
  it("hides assets the campaign's rule lines exclude, and keeps the rest", () => {
    const filtered = selectFilteredAssetCollectionMap(assetCollectionMap, {
      lines: ["!asset:** [_core.supernatural=true]"],
    });

    expect(listedAssetIds(filtered)).toEqual([plainAsset._id]);
  });

  it("hides assets a preset excludes where the ruleset offers that preset", () => {
    const filtered = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      { presetId: "no-supernatural" },
      "starforged",
    );

    expect(listedAssetIds(filtered)).toEqual([plainAsset._id]);
  });

  it("applies a preset for a campaign on a copied ruleset, whose catalogue id is not a package id", () => {
    // A user copy of a ruleset carries its own catalogue id (a generated
    // uuid in production) while its loaded package keeps the original's
    // content — supernatural tags included. The preset source for such a
    // campaign must be that loaded package, not the catalogue id, or the
    // preset lines vanish and supernatural assets are still offered.
    const copiedRulesetId = "b8f3e2a4-1234-4abc-9def-0123456789ab";
    const loadedPackage = {
      _id: "starforged",
      assets: {
        collection: {
          contents: { [supernaturalAsset._id]: supernaturalAsset },
        },
      },
    } as unknown as Datasworn.Ruleset;

    const filtered = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      { presetId: "no-supernatural" },
      contentFilterPresetSource(
        copiedRulesetId,
        copiedRulesetId,
        loadedPackage,
      ),
    );

    expect(listedAssetIds(filtered)).toEqual([plainAsset._id]);
  });

  it("falls back to the campaign's ruleset id while another ruleset is loaded", () => {
    // The loaded package is a different ruleset's, so it must not vouch
    // for this campaign's preset; the campaign's own (package) id decides,
    // and a shipped Starforged campaign still gets the preset.
    const loadedPackage = {
      _id: "classic",
      assets: {
        collection: { contents: { asset: plainAsset } },
      },
    } as unknown as Datasworn.Ruleset;

    const filtered = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      { presetId: "no-supernatural" },
      contentFilterPresetSource("starforged", "classic", loadedPackage),
    );

    expect(listedAssetIds(filtered)).toEqual([plainAsset._id]);
  });

  it("falls back to the ruleset id with no package loaded, and to the loaded package with no campaign", () => {
    // No package loaded: a shipped ruleset id still decides on its own.
    const byId = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      { presetId: "no-supernatural" },
      contentFilterPresetSource("starforged", "starforged", undefined),
    );
    expect(listedAssetIds(byId)).toEqual([plainAsset._id]);

    // No campaign id (the picker's campaign is the current one): the
    // loaded package for the active ruleset decides.
    const loadedPackage = {
      _id: "starforged",
      assets: {
        collection: {
          contents: { [supernaturalAsset._id]: supernaturalAsset },
        },
      },
    } as unknown as Datasworn.Ruleset;
    const byPackage = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      { presetId: "no-supernatural" },
      contentFilterPresetSource(undefined, "some-copy-id", loadedPackage),
    );
    expect(listedAssetIds(byPackage)).toEqual([plainAsset._id]);
  });

  it("ignores a preset the ruleset does not offer, but still applies the rule lines (#396)", () => {
    const filtered = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      {
        presetId: "no-supernatural",
        lines: ["!asset:invented/path/woodcutter"],
      },
      "classic",
    );

    expect(listedAssetIds(filtered)).toEqual([supernaturalAsset._id]);
  });

  it("still returns a filtered-out asset by id, and leaves the source maps untouched", () => {
    const filtered = selectFilteredAssetCollectionMap(assetCollectionMap, {
      lines: ["!asset:** [_core.supernatural=true]"],
    });

    // The selector's own map answers by exact id: the hidden asset is
    // absent under its expected id, and the shown asset resolves to
    // itself under its own.
    expect(filtered[pathCollection._id].contents?.seer).toBeUndefined();
    expect(filtered[pathCollection._id].contents?.woodcutter).toBe(plainAsset);
    expect(listedAssetIds(filtered)).not.toContain(supernaturalAsset._id);
    // Id lookups stay unfiltered (#374): a character who already holds
    // the asset keeps it on their sheet.
    expect(assetMap[supernaturalAsset._id]).toBe(supernaturalAsset);
    expect(listedAssetIds(assetCollectionMap)).toContain(
      supernaturalAsset._id,
    );
  });

  it("offers presets from the base ruleset and its enabled expansions together (#681)", () => {
    // A tag that only an enabled expansion carries must still offer the
    // preset whose lines test it (#681): the preset source is the base
    // package merged with the expansions' content, not the base alone.
    const basePackage = {
      _id: "starforged",
      assets: {
        collection: { contents: { asset: plainAsset } },
      },
    } as unknown as Datasworn.Ruleset;

    const expansionWithSupernatural = {
      _id: "test-expansion",
      assets: {
        collection: {
          contents: { [supernaturalAsset._id]: supernaturalAsset },
        },
      },
    } as unknown as Datasworn.Expansion;

    // Without the expansion, the base package carries no supernatural tag.
    const withoutExpansion = contentFilterPresetSource(
      "starforged",
      "starforged",
      basePackage,
    );
    const filteredWithout = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      { presetId: "no-supernatural" },
      withoutExpansion,
    );
    // The preset is not offered (no supernatural tag in the base alone),
    // so the supernatural asset stays.
    expect(listedAssetIds(filteredWithout)).toContain(supernaturalAsset._id);

    // With the expansion enabled, its supernatural tag offers the preset.
    const withExpansion = contentFilterPresetSource(
      "starforged",
      "starforged",
      basePackage,
      [expansionWithSupernatural],
    );
    const filteredWith = selectFilteredAssetCollectionMap(
      assetCollectionMap,
      { presetId: "no-supernatural" },
      withExpansion,
    );
    expect(listedAssetIds(filteredWith)).toEqual([plainAsset._id]);
  });

  it("skips retired assets beside the hidden ones, and changes nothing with none retired (#772)", () => {
    const retired = [plainAsset._id];

    // Retired alone (no campaign filter) is still skipped.
    expect(
      listedAssetIds(
        selectFilteredAssetCollectionMap(assetCollectionMap, undefined, undefined, retired),
      ),
    ).toEqual([supernaturalAsset._id]);

    // Beside a rule line hiding the supernatural asset, both are out.
    expect(
      listedAssetIds(
        selectFilteredAssetCollectionMap(
          assetCollectionMap,
          { lines: ["!asset:** [_core.supernatural=true]"] },
          undefined,
          retired,
        ),
      ),
    ).toEqual([]);

    // With no retired ids the map is returned as-is, as before.
    expect(
      selectFilteredAssetCollectionMap(assetCollectionMap, undefined, undefined, []),
    ).toBe(assetCollectionMap);
    expect(
      selectFilteredAssetCollectionMap(assetCollectionMap, undefined, undefined),
    ).toBe(assetCollectionMap);
  });

  it("changes nothing for an empty or missing filter", () => {
    expect(
      selectFilteredAssetCollectionMap(assetCollectionMap, undefined),
    ).toBe(assetCollectionMap);
    expect(selectFilteredAssetCollectionMap(assetCollectionMap, {})).toBe(
      assetCollectionMap,
    );
    expect(
      selectFilteredAssetCollectionMap(assetCollectionMap, { lines: [] }),
    ).toBe(assetCollectionMap);
  });

  it("changes nothing for a filter whose lines all malform", () => {
    // Both selectors parse through the one parseCampaignFilter: lines
    // that parse to no rules resolve to no filter, so the input map is
    // returned as-is, exactly as the oracle selector does.
    expect(
      selectFilteredAssetCollectionMap(assetCollectionMap, {
        lines: ["not a rule"],
      }),
    ).toBe(assetCollectionMap);
  });
});
