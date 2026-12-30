import { describe, expect, it, vi } from "vitest";
import { classic } from "@datasworn-community/ironsworn-classic";
import { starforged } from "@datasworn-community/starforged";
import { sundered_isles } from "@datasworn-community/sundered-isles";
import { dataswornPackageProblem } from "data/mountedRulesets";
import {
  applyChange,
  type RulesetContent,
} from "../../../../../supabase/functions/shared/rulesetChanges";
import {
  buildRulesetAssetChoices,
  makeRulesetAssetSaveCallback,
  rulesetAssetAddChange,
  rulesetAssetEditChange,
  rulesetAssetRemoveChange,
  rulesetAssetToDraft,
} from "../rulesetAssetAdapter";
import type { AssetFormDraft } from "pages/Homebrew/HomebrewEditorPage/AssetsSection/Assets/AssetFormTypes";
import { convertHomebrewAssetDocumentsToCollections } from "functions/convertHomebrewAssetDocumentsToCollections";
import type {
  HomebrewAssetControl,
  HomebrewAssetOption,
} from "api-calls/homebrew/assets/assets/_homebrewAssets.type";

// Seam under test (#739): the ruleset asset adapter turns a stored
// Datasworn asset into the storage-free asset form's draft and back
// through a ruleset change, keeping every field the form doesn't show.
// Packages are the real shipped ones: Ironsworn, Starforged, and
// Starforged with Sundered Isles merged in as a copy holding it would stand.

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Every asset in a package's assets section, nested collections included. */
function allAssets(content: RulesetContent): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visitCollection = (node: unknown) => {
    const collection = asRecord(node);
    if (!collection) return;
    const contents = asRecord(collection.contents);
    for (const item of Object.values(contents ?? {})) {
      const record = asRecord(item);
      if (record && record.type === "asset") found.push(record);
    }
    const collections = asRecord(collection.collections);
    for (const child of Object.values(collections ?? {})) {
      visitCollection(child);
    }
  };
  const assets = asRecord(content.assets);
  for (const node of Object.values(assets ?? {})) {
    visitCollection(node);
  }
  return found;
}

/** Starforged with Sundered Isles' asset collections merged over it. */
function starforgedWithSundered(): RulesetContent {
  const merged = clone(starforged) as unknown as RulesetContent;
  const extra = clone(sundered_isles) as unknown as RulesetContent;
  const assets = asRecord(merged.assets) ?? {};
  const extraAssets = asRecord(extra.assets) ?? {};
  merged.assets = { ...extraAssets, ...assets };
  return merged;
}

const packages: { name: string; content: () => RulesetContent }[] = [
  { name: "Ironsworn", content: () => clone(classic) as unknown as RulesetContent },
  {
    name: "Starforged",
    content: () => clone(starforged) as unknown as RulesetContent,
  },
  { name: "Starforged with Sundered Isles", content: starforgedWithSundered },
];

describe("ruleset asset round trips", () => {
  for (const { name, content } of packages) {
    it(`${name}: saving every asset's draft unchanged gives the same asset back`, () => {
      const data = content();
      const assets = allAssets(data);
      expect(assets.length).toBeGreaterThan(40);

      for (const asset of assets) {
        const draft = rulesetAssetToDraft(asset as never);
        const built = rulesetAssetEditChange(data, String(asset._id), draft);
        if ("refused" in built) {
          throw new Error(
            `${name}: ${String(asset._id)} refused: ${built.refused}`,
          );
        }
        expect(built.change.object).toEqual(asset);
      }
    });
  }

  it("edits the shown fields and keeps the unshown ones", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const hawk = allAssets(data).find(
      (asset) => asset._id === "asset:classic/companion/hawk",
    );
    if (!hawk) throw new Error("Hawk not found in Ironsworn");
    const draft: AssetFormDraft = {
      ...rulesetAssetToDraft(hawk as never),
      abilities: rulesetAssetToDraft(hawk as never).abilities.map(
        (ability, index) =>
          index === 0
            ? { ...ability, text: "When you journey, add +1 and name the way." }
            : ability,
      ),
    };
    const built = rulesetAssetEditChange(
      data,
      "asset:classic/companion/hawk",
      draft,
    );
    if ("refused" in built) throw new Error(built.refused);
    const object = (built.change.object ?? {}) as Record<string, unknown>;
    const abilities = object.abilities as Record<string, unknown>[];
    const storedAbilities = hawk.abilities as Record<string, unknown>[];
    expect(abilities[0].text).toBe("When you journey, add +1 and name the way.");
    // The ability's enhancements, the control's moves and the asset's
    // source and flags are fields the form doesn't show as such: they
    // stand exactly as stored.
    expect(abilities[0].enhance_moves).toEqual(storedAbilities[0].enhance_moves);
    expect(abilities[0]._id).toBe(storedAbilities[0]._id);
    expect(object.controls).toEqual(hawk.controls);
    expect(object.options).toEqual(hawk.options);
    expect(object._source).toEqual(hawk._source);
    expect(object.category).toBe(hawk.category);
    expect(object.count_as_impact).toBe(hawk.count_as_impact);
    expect(object.shared).toBe(hawk.shared);
    expect(object._id).toBe(hawk._id);
  });

  it("keeps a surviving ability's own unshown fields when an earlier ability is deleted", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const hawk = allAssets(data).find(
      (asset) => asset._id === "asset:classic/companion/hawk",
    );
    if (!hawk) throw new Error("Hawk not found in Ironsworn");
    const storedAbilities = hawk.abilities as Record<string, unknown>[];
    // Delete the middle ability: the third stands with its own record.
    const draft: AssetFormDraft = {
      ...rulesetAssetToDraft(hawk as never),
      abilities: rulesetAssetToDraft(hawk as never).abilities.filter(
        (_ability, index) => index !== 1,
      ),
    };
    const built = rulesetAssetEditChange(
      data,
      "asset:classic/companion/hawk",
      draft,
    );
    if ("refused" in built) throw new Error(built.refused);
    const abilities = (built.change.object?.abilities ?? []) as Record<
      string,
      unknown
    >[];
    expect(abilities).toHaveLength(2);
    expect(abilities[1].text).toBe(storedAbilities[2].text);
    expect(abilities[1]._id).toBe(storedAbilities[2]._id);
    expect(abilities[1].enhance_moves).toEqual(
      storedAbilities[2].enhance_moves,
    );
  });

  it("keeps a surviving control's own unshown fields when an earlier control is deleted", () => {
    const data = starforgedWithSundered();
    const withTwoControls = allAssets(data).find((asset) => {
      const controls = asRecord(asset.controls);
      return controls && Object.keys(controls).length >= 2;
    });
    if (!withTwoControls)
      throw new Error("No two-control asset in Starforged with Sundered Isles");
    const storedControls = withTwoControls.controls as Record<
      string,
      Record<string, unknown>
    >;
    const storedKeys = Object.keys(storedControls);
    const draft: AssetFormDraft = {
      ...rulesetAssetToDraft(withTwoControls as never),
      controls: rulesetAssetToDraft(withTwoControls as never).controls.slice(1),
    };
    const built = rulesetAssetEditChange(
      data,
      String(withTwoControls._id),
      draft,
    );
    if ("refused" in built) throw new Error(built.refused);
    const controls = (built.change.object?.controls ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    expect(Object.keys(controls)).toEqual(storedKeys.slice(1));
    expect(controls[storedKeys[1]]).toEqual(storedControls[storedKeys[1]]);
  });
});

describe("adding an asset by hand", () => {
  const gull = (): AssetFormDraft => ({
    label: "Gull",
    requirement: "Your gull can aid you while it is aloft.",
    assetCollectionId: "asset_collection:classic/companion",
    abilities: [
      { name: "Far-seeing", text: "When you undertake a journey, add +1." },
      { name: "Loud", text: "When you face danger, add +1." },
      { name: "Faithful", text: "When your gull aids you, take +1 momentum." },
    ],
    options: [{ type: "text", label: "Name" }],
    controls: [
      { type: "conditionMeter", label: "Health", min: 0, max: 3 },
    ],
  });

  it("builds a complete asset in the collection's namespace that passes the Datasworn validator", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetAssetAddChange(data, gull());
    if ("refused" in built) throw new Error(built.refused);
    expect(built.change.targetId).toBe("asset:classic/companion/gull");
    expect(built.change.parentId).toBe("asset_collection:classic/companion");

    const applied = applyChange(
      { content: data, settings: {} },
      built.change,
      (changed) => dataswornPackageProblem(changed),
    );
    if ("refused" in applied) throw new Error(applied.refused);
    const added = allAssets(applied.content).find(
      (asset) => asset._id === "asset:classic/companion/gull",
    );
    expect(added).toBeTruthy();
    expect(added?.name).toBe("Gull");
    expect(added?.category).toBe("Companion Assets");
    const abilities = added?.abilities as Record<string, unknown>[];
    expect(abilities).toHaveLength(3);
    expect(abilities[0].text).toContain("add +1");
  });

  it("makes the id unique within the collection when the name is taken", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetAssetAddChange(data, {
      ...gull(),
      label: "Hawk",
    });
    if ("refused" in built) throw new Error(built.refused);
    expect(built.change.targetId).toBe("asset:classic/companion/hawk_2");
  });

  it("builds select options and controls a validator accepts, with a null value", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetAssetAddChange(data, {
      ...gull(),
      label: "Weather Vane",
      options: [{ type: "select", label: "Material", options: ["Iron", "Wood"] }],
      controls: [
        { type: "select", label: "Equipped", options: ["Held", "Stowed"] },
      ],
    });
    if ("refused" in built) throw new Error(built.refused);
    const applied = applyChange(
      { content: data, settings: {} },
      built.change,
      (changed) => dataswornPackageProblem(changed),
    );
    if ("refused" in applied) throw new Error(applied.refused);
    const added = allAssets(applied.content).find(
      (asset) => asset._id === built.change.targetId,
    );
    expect(added).toBeTruthy();
    const options = added?.options as Record<string, Record<string, unknown>>;
    expect(options.material.value).toBeNull();
    const controls = added?.controls as Record<string, Record<string, unknown>>;
    expect(controls.equipped.value).toBeNull();
  });

  it("refuses an add with no collection picked", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const draft = gull();
    delete draft.assetCollectionId;
    const built = rulesetAssetAddChange(data, draft);
    expect(built).toEqual({ refused: expect.stringContaining("collection") });
  });
});

describe("a hand-made asset matches the stored-asset converter (#1298)", () => {
  it("builds the same option and control records", () => {
    const controls: HomebrewAssetControl[] = [
      { type: "checkbox", label: "Equipped" },
      { type: "select", label: "Grip", options: ["Held", "Stowed"] },
      { type: "conditionMeter", label: "Integrity", min: 0, max: 5 },
    ];
    const options: HomebrewAssetOption[] = [
      { type: "text", label: "Name" },
      { type: "select", label: "Material", options: ["Iron", "Wood"] },
    ];
    const converted = convertHomebrewAssetDocumentsToCollections(
      "hb",
      {
        combat: {
          collectionId: "hb_collection",
          label: "Combat Assets",
        },
      },
      {
        hawk: {
          collectionId: "hb_collection",
          categoryKey: "combat",
          label: "Hawk",
          abilities: [],
          controls: [...controls],
          options: [...options],
        },
      },
    );
    const convertedAsset = converted.combat.contents!["hawk"];
    const content = {
      assets: {
        combat: {
          _id: "asset_collection:hb/combat",
          type: "asset_collection",
          name: "Combat Assets",
          contents: {},
          collections: {},
        },
      },
    } as unknown as RulesetContent;
    const built = rulesetAssetAddChange(content, {
      label: "Hawk",
      abilities: [],
      controls: [...controls],
      options: [...options],
      assetCollectionId: "asset_collection:hb/combat",
    });
    if ("refused" in built) throw new Error(built.refused);
    const object = built.change.object ?? {};
    expect(object.options).toEqual(convertedAsset.options);
    expect(object.controls).toEqual(convertedAsset.controls);
  });
});

describe("removing an asset by hand", () => {
  it("builds a remove change naming the asset and its collection", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const built = rulesetAssetRemoveChange(
      data,
      "asset:classic/companion/hawk",
    );
    if ("refused" in built) throw new Error(built.refused);
    expect(built.change).toEqual({
      kind: "asset",
      operation: "remove",
      targetId: "asset:classic/companion/hawk",
      parentId: "asset_collection:classic/companion",
    });
  });
});

describe("choices from the ruleset", () => {
  it("builds the ruleset's asset collections and no replaceable assets", () => {
    const data = clone(classic) as unknown as RulesetContent;
    const choices = buildRulesetAssetChoices(data);
    expect(choices.assets).toEqual({});
    expect(
      choices.collections?.some(
        (collection) =>
          collection.id === "asset_collection:classic/companion",
      ),
    ).toBe(true);
    expect(
      choices.collections?.some(
        (collection) => collection.id === "asset_collection:classic/path",
      ),
    ).toBe(true);
  });

  it("leaves out collections that only enhance another's assets", () => {
    const data = starforgedWithSundered();
    const choices = buildRulesetAssetChoices(data);
    // Sundered Isles' companion collection enhances Starforged's: the
    // tab and the character picker hide it, and so does the picker.
    expect(
      choices.collections?.some(
        (collection) =>
          collection.id === "asset_collection:sundered_isles/companion",
      ),
    ).toBe(false);
    expect(
      choices.collections?.some(
        (collection) =>
          collection.id === "asset_collection:starforged/companion",
      ),
    ).toBe(true);
  });
});

describe("the save callback", () => {
  it("refuses a validator-rejected edit in its words and makes no apply call", async () => {
    const data = clone(classic) as unknown as RulesetContent;
    const applyChangeFn = vi.fn(async () => {
      throw new Error("apply must not be called");
    });
    const save = makeRulesetAssetSaveCallback({
      snapshot: { content: data, settings: {}, updatedAt: "2026-01-01" },
      rulesetId: "ruleset-1",
      refresh: async () => {},
      existingAssetId: "asset:classic/companion/hawk",
      applyChangeFn: applyChangeFn as never,
      validate: () => "name is shorter than the minimum length 1",
    });
    const hawk = allAssets(data).find(
      (asset) => asset._id === "asset:classic/companion/hawk",
    );
    if (!hawk) throw new Error("Hawk not found in Ironsworn");
    await expect(save(rulesetAssetToDraft(hawk as never))).rejects.toThrow(
      "name is shorter than the minimum length 1",
    );
    expect(applyChangeFn).not.toHaveBeenCalled();
  });

  it("hands the applied snapshot to onApplied after a successful apply", async () => {
    const data = clone(classic) as unknown as RulesetContent;
    const nextSnapshot = {
      content: data,
      settings: {},
      updatedAt: "2026-01-02",
    };
    const applyChangeFn = vi.fn(async () => ({
      snapshot: nextSnapshot,
      changeId: "change-1",
    }));
    const onApplied = vi.fn();
    const save = makeRulesetAssetSaveCallback({
      snapshot: { content: data, settings: {}, updatedAt: "2026-01-01" },
      rulesetId: "ruleset-1",
      refresh: async () => {},
      applyChangeFn: applyChangeFn as never,
      onApplied,
    });
    await save(gullDraftForSave());
    expect(applyChangeFn).toHaveBeenCalledTimes(1);
    expect(onApplied).toHaveBeenCalledWith(nextSnapshot);
  });

  function gullDraftForSave(): AssetFormDraft {
    return {
      label: "Gull",
      assetCollectionId: "asset_collection:classic/companion",
      abilities: [{ text: "When you journey, add +1." }],
      options: [],
      controls: [],
    };
  }
});
