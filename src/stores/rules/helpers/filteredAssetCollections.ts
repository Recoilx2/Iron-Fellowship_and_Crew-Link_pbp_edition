import { Datasworn } from "@datasworn-community/core";
import type { CampaignContentFilter } from "api-calls/campaign/_campaign.type";
import {
  isShown,
  parseFilter,
  presetsFor,
  type ContentFilterRulesetSource,
  type ParsedContentFilter,
} from "functions/contentFilter";

/**
 * What a campaign's preset is checked against. A campaign carries its
 * ruleset's catalogue id, which is not the package's Datasworn id: a
 * user copy of a ruleset has a catalogue id of its own, so looking the
 * preset up by that id finds nothing and the preset would silently
 * vanish. When the campaign's ruleset is the one loaded in the store,
 * the loaded package decides instead — presetsFor scans its content,
 * so a copy (or a mounted ruleset) offers the presets its tagged
 * content carries. Enabled expansions join the scan (#681): a tag that
 * only an expansion carries still offers the preset whose lines test
 * it. While another ruleset is loaded (or none is), there is no package
 * to scan and the campaign's ruleset id decides on its own, as it did
 * before.
 */
export function contentFilterPresetSource(
  campaignRulesetId: string | undefined,
  loadedRulesetId: string,
  baseRuleset: Datasworn.Ruleset | undefined,
  expansionPackages: readonly Datasworn.Expansion[] = [],
): ContentFilterRulesetSource {
  const rulesetId = campaignRulesetId ?? loadedRulesetId;
  if (baseRuleset && rulesetId === loadedRulesetId) {
    if (expansionPackages.length > 0) {
      // Merge the base package with the expansions' content so presetsFor
      // scans every enabled package's tags, not the base alone (#681).
      // The synthetic `expansions` key is scanned recursively by
      // collectMarkedTags alongside the base package's own content keys.
      return {
        ...baseRuleset,
        expansions: [...expansionPackages],
      } as unknown as ContentFilterRulesetSource;
    }
    return baseRuleset as unknown as ContentFilterRulesetSource;
  }
  return rulesetId;
}

/**
 * The rule lines a campaign's content filter applies (#374, decision
 * #396): the chosen preset's lines first (only when the campaign's
 * ruleset offers that preset), then the campaign's own rule lines, so
 * a rule line can override the preset. An empty filter resolves to no
 * lines and changes nothing.
 */
export function contentFilterLines(
  filter: CampaignContentFilter | undefined,
  ruleset?: ContentFilterRulesetSource,
): string[] {
  if (!filter) {
    return [];
  }
  const lines: string[] = [];
  if (filter.presetId) {
    const preset = presetsFor(ruleset).find(
      (candidate) => candidate.id === filter.presetId,
    );
    if (preset) {
      lines.push(...preset.lines);
    }
  }
  if (filter.lines) {
    lines.push(...filter.lines);
  }
  return lines;
}

/**
 * The campaign's filter parsed, or undefined when it resolves to no
 * rules and changes nothing: no lines, or lines that parse to no
 * rules. The oracle filter and the asset selector both parse through
 * this one function, so a filter behaves the same in both.
 */
export function parseCampaignFilter(
  filter: CampaignContentFilter | undefined,
  ruleset?: ContentFilterRulesetSource,
): ParsedContentFilter | undefined {
  const lines = contentFilterLines(filter, ruleset);
  if (lines.length === 0) {
    return undefined;
  }
  const parsed = parseFilter(lines);
  return parsed.rules.length > 0 ? parsed : undefined;
}

/**
 * The filtered asset collections a picker offers: every collection of
 * the rules store's asset map, with the assets the campaign's content
 * filter hides removed (#374) and the ruleset's retired assets removed
 * (#772). Id lookups stay unfiltered — the rules store's asset map is
 * untouched, so an asset a character already has still resolves by id
 * and shows on their sheet. With no filter (or a filter resolving to
 * no lines) and no retired assets the input map is returned as-is.
 */
export function selectFilteredAssetCollectionMap(
  assetCollectionMap: Record<string, Datasworn.AssetCollection>,
  filter: CampaignContentFilter | undefined,
  ruleset?: ContentFilterRulesetSource,
  retiredAssetIds: readonly string[] = [],
): Record<string, Datasworn.AssetCollection> {
  const parsed = parseCampaignFilter(filter, ruleset);
  if (!parsed && retiredAssetIds.length === 0) {
    return assetCollectionMap;
  }
  const retired = new Set(retiredAssetIds);

  const filtered: Record<string, Datasworn.AssetCollection> = {};
  for (const [collectionId, collection] of Object.entries(
    assetCollectionMap,
  )) {
    if (!collection.contents) {
      filtered[collectionId] = collection;
      continue;
    }
    // Retired ids are assets' full _ids; a package's contents keys are
    // short ids, so the check is on the asset, never the key.
    const contents = Object.fromEntries(
      Object.entries(collection.contents).filter(
        ([, asset]) =>
          !retired.has(asset._id) && (!parsed || isShown(parsed, asset)),
      ),
    );
    filtered[collectionId] =
      Object.keys(contents).length ===
      Object.keys(collection.contents).length
        ? collection
        : { ...collection, contents };
  }
  return filtered;
}
