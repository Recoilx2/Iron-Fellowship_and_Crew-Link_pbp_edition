import { UseFormWatch } from "react-hook-form";
import { Form } from "../CharacterCreatePageContent";
import { useStore } from "stores/store";
import { usePlayContextRules } from "hooks/usePlayContextRules";
import { useMemo } from "react";

export function useSyncHomebrewContent(
  watch: UseFormWatch<Form>,
  campaignId?: string
) {
  const expansionMap = watch("enabledExpansionMap");

  const expansions = useMemo(
    () =>
      Object.keys(expansionMap ?? {}).filter(
        (expansionId) => expansionMap[expansionId]
      ),
    [expansionMap]
  );
  const campaignExpansions = useStore((store) =>
    campaignId
      ? store.campaigns.campaignMap[campaignId]?.expansionIds
      : undefined
  );

  // The creation page loads the effective ruleset itself, because the
  // form may only build once that load settles (and its retry owns the
  // failure state); this sync follows the expansions through the same
  // play-context hook as the campaign and sheet pages (#287): the
  // campaign's expansions in a campaign, the form's chosen ones on its
  // own.
  usePlayContextRules(
    undefined,
    (campaignId ? campaignExpansions : expansions) ?? []
  );
}
