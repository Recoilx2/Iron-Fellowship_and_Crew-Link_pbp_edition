import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  Grid,
  Tab,
  Tabs,
} from "@mui/material";
import { useCallback, useMemo, useState } from "react";
import { AssetDocument } from "api-calls/assets/_asset.type";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";
import { AssetCardSearch } from "./AssetCardSearch";
import { AssetCardDialogCard } from "./AssetCardDialogCard";
import { Datasworn } from "@datasworn-community/core";
import { rulesetSourceFromRules, settingFor } from "config/rulesetSettings";
import { useStore } from "stores/store";
import {
  contentFilterPresetSource,
  selectFilteredAssetCollectionMap,
} from "stores/rules/helpers/filteredAssetCollections";

export interface AssetCardDialogProps {
  open: boolean;
  loading?: boolean;
  handleClose: () => void;
  handleAssetSelection: (asset: Omit<AssetDocument, "order">) => void;
  actionIsHide?: boolean;
  campaignId?: string;
}

export function AssetCardDialog(props: AssetCardDialogProps) {
  const { open, loading, handleClose, handleAssetSelection, actionIsHide = false, campaignId } = props;

  const allAssetGroups = useStore(
    (store) => store.rules.assetMaps.assetCollectionMap
  );
  const loadedRulesetId = useStore((store) => store.rules.loadedRulesetId);
  const baseRuleset = useStore((store) => store.rules.baseRuleset);
  const rulesetSettings = useStore((store) => store.rules.rulesetSettings);
  const currentCampaign = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign
  );
  const campaigns = useStore((store) => store.campaigns.campaignMap);

  // An explicit campaignId names the campaign this picker is for (the
  // create-character page passes one), so it wins over whichever
  // campaign happens to be current; without one, the current campaign
  // is the picker's campaign.
  const pickerCampaign =
    (campaignId ? campaigns[campaignId] : undefined) ?? currentCampaign;
  const hiddenAssets = pickerCampaign?.hiddenAssetIds;
  const contentFilter = pickerCampaign?.contentFilter;

  // The loaded ruleset's retired assets (#772) are skipped by the one
  // filter helper too, beside the content filter below; what a
  // character already holds still resolves by id elsewhere.
  const retiredAssetIds = useMemo(
    () =>
      settingFor(
        rulesetSourceFromRules({
          loadedRulesetId,
          baseRuleset,
          rulesetSettings,
        }),
        "retiredAssets",
      ),
    [loadedRulesetId, baseRuleset, rulesetSettings],
  );

  // The campaign's content filter hides matching assets from this
  // picker (and its search), on top of the hidden-asset list above;
  // id lookups elsewhere stay unfiltered (#374). The preset is gated
  // on the picker campaign's own ruleset, not the loaded one — and
  // when that ruleset is the loaded one, its package is what the
  // preset is checked against, so a copied ruleset (whose catalogue
  // id is not a package id) still offers the preset.
  const assetGroups = useMemo(
    () =>
      selectFilteredAssetCollectionMap(
        allAssetGroups,
        contentFilter,
        contentFilterPresetSource(
          pickerCampaign?.rulesetId,
          loadedRulesetId,
          baseRuleset
        ),
        retiredAssetIds
      ),
    [
      allAssetGroups,
      contentFilter,
      pickerCampaign?.rulesetId,
      loadedRulesetId,
      baseRuleset,
      retiredAssetIds,
    ]
  );

  const [selectedTabId, setSelectedTabId] = useState<string>(
    Object.keys(assetGroups)[0]
  );
  const [searchedAssetId, setSearchedAssetId] = useState<string>();
  const handleSearch = useCallback((groupId: string, assetId: string) => {
    setSelectedTabId(groupId);
    setSearchedAssetId(assetId);
  }, []);
  const clearSearch = useCallback(() => setSearchedAssetId(undefined), []);

  const onAssetSelect = (asset: Datasworn.Asset) => {
    const enabledAbilities: Record<number, boolean> = {};
    asset.abilities.map((ability, index) => {
      enabledAbilities[index] = ability.enabled;
    });
    const storedAsset: Omit<AssetDocument, "order"> = {
      id: asset._id,
      enabledAbilities,
    };
    handleAssetSelection(storedAsset);
  };

  return (
    <Dialog open={open} onClose={handleClose} maxWidth={"md"} fullWidth>
      <DialogTitleWithCloseButton
        onClose={handleClose}
        actions={
          <Box display={{ xs: "none", sm: "block" }}>
            <AssetCardSearch
              handleSearch={handleSearch}
              assetGroups={assetGroups}
            />
          </Box>
        }
      >
        Select an asset
      </DialogTitleWithCloseButton>
      <DialogContent>
        <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
          <Box display={{ xs: "block", sm: "none" }}>
            <AssetCardSearch
              handleSearch={handleSearch}
              assetGroups={assetGroups}
            />
          </Box>
          <Tabs
            value={selectedTabId}
            onChange={(evt, value) => setSelectedTabId(value)}
            variant={"scrollable"}
            scrollButtons={"auto"}
          >
            {Object.keys(assetGroups)
              .filter((group) => !assetGroups[group].enhances)
              .map((groupKey, index) => (
                <Tab
                  label={assetGroups[groupKey].name}
                  value={groupKey}
                  key={index}
                />
              ))}
          </Tabs>
        </Box>
        <Box py={1}>
          {/* {showSharedAssetWarning && assetGroups[selectedTabId]. && (
            <Alert severity={"warning"}>
              <AlertTitle>Shared Assets</AlertTitle>
              These assets are shared amongst characters playing together in a
              campaign. If you plan on playing with multiple characters, add
              these assets to your campaign, instead of to your character.
            </Alert>
          )} */}
          <MarkdownRenderer
            markdown={assetGroups[selectedTabId]?.description ?? ""}
          />
          <Grid container spacing={1} mt={2}>
            {Object.values(assetGroups[selectedTabId]?.contents ?? {}).map(
              (asset, index) => {
                const isHidden = hiddenAssets?.includes(asset._id);
                if (!actionIsHide && isHidden) {
                  return;
                }

                let selectLabel;
                if (actionIsHide) {
                  selectLabel = isHidden ? "Unhide" : "Hide";
                }

                return (
                  <Grid item xs={12} sm={6} md={4} key={index}>
                    <AssetCardDialogCard
                      assetId={asset._id}
                      selectAsset={() => onAssetSelect(asset)}
                      loading={loading}
                      searched={asset._id === searchedAssetId}
                      clearSearched={clearSearch}
                      selectLabel={selectLabel}
                      disabled={isHidden}
                    />
                  </Grid>
                )
              }
            )}
          </Grid>
        </Box>
      </DialogContent>
      <DialogActions
        sx={(theme) => ({
          backgroundColor: theme.palette.darkGrey.main,
          color: theme.palette.darkGrey.contrastText,
        })}
      >
        <Button
          onClick={() => handleClose()}
          color={"inherit"}
          disabled={loading}
        >
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
