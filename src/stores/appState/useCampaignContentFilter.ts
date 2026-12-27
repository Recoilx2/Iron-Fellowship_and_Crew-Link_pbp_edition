import { useMemo } from "react";
import { useStore } from "stores/store";
import type { CampaignContentFilter } from "api-calls/campaign/_campaign.type";
import type { ContentFilterRulesetSource } from "functions/contentFilter";
import { contentFilterPresetSource } from "stores/rules/helpers/filteredAssetCollections";

/**
 * What a campaign picker reads of the campaign's content filter: the
 * stored selection and what its chosen preset is checked against.
 */
export interface CampaignContentFilterReads {
  /** The campaign's stored filter selection, undefined when it has none. */
  contentFilter: CampaignContentFilter | undefined;
  /** What the campaign's chosen preset is checked against. */
  presetSource: ContentFilterRulesetSource;
}

export interface UseCampaignContentFilterOptions {
  /**
   * A caller outside the current campaign (the character create page
   * opened from a campaign, #681) passes that campaign's id; the filter
   * and ruleset read from it instead of the current campaign.
   */
  campaignIdOverride?: string;
  /**
   * Whether the preset source scans the enabled expansion packages'
   * content too (#681). The roll path and the chat oracle picker do;
   * the chat composer and the sheet's oracle list still read the base
   * package alone. This hook keeps each caller's reads as they are —
   * unifying them would change what a filter offers, which is a
   * behaviour change for a bug ticket, not this cleanup.
   */
  includeExpansionPackages?: boolean;
}

/**
 * The one hook the campaign pickers read their content filter through
 * (#648): the store reads and the preset source, copied at each call
 * site before. The predicate or filtered maps a picker builds from
 * these reads stay at the call site — they differ per picker.
 */
export function useCampaignContentFilter({
  campaignIdOverride,
  includeExpansionPackages = false,
}: UseCampaignContentFilterOptions = {}): CampaignContentFilterReads {
  const contentFilter = useStore((store) =>
    campaignIdOverride
      ? store.campaigns.campaignMap[campaignIdOverride]?.contentFilter
      : store.campaigns.currentCampaign.currentCampaign?.contentFilter,
  );
  const campaignRulesetId = useStore((store) =>
    campaignIdOverride
      ? store.campaigns.campaignMap[campaignIdOverride]?.rulesetId
      : store.campaigns.currentCampaign.currentCampaign?.rulesetId,
  );
  const loadedRulesetId = useStore((store) => store.rules.loadedRulesetId);
  const baseRuleset = useStore((store) => store.rules.baseRuleset);
  const expansionPackages = useStore((store) => store.rules.expansionPackages);
  const presetSource = useMemo(
    () =>
      contentFilterPresetSource(
        campaignRulesetId,
        loadedRulesetId,
        baseRuleset,
        includeExpansionPackages ? expansionPackages : [],
      ),
    [
      campaignRulesetId,
      loadedRulesetId,
      baseRuleset,
      expansionPackages,
      includeExpansionPackages,
    ],
  );
  return { contentFilter, presetSource };
}
