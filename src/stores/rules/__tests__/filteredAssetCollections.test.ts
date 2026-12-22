import { describe, expect, it } from "vitest";
import { Datasworn } from "@datasworn-community/core";

import { selectFilteredAssetCollectionMap } from "../helpers/filteredAssetCollections";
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
  contents: {
    [supernaturalAsset._id]: supernaturalAsset,
    [plainAsset._id]: plainAsset,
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

    expect(listedAssetIds(filtered)).not.toContain(supernaturalAsset._id);
    // Id lookups stay unfiltered (#374): a character who already holds
    // the asset keeps it on their sheet.
    expect(assetMap[supernaturalAsset._id]).toBe(supernaturalAsset);
    expect(listedAssetIds(assetCollectionMap)).toContain(
      supernaturalAsset._id,
    );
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
});
