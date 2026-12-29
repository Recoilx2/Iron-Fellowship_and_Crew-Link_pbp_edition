import { Box, Grid, IconButton, Typography } from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import { useId } from "react";
import type { Datasworn } from "@datasworn-community/core";
import { AssetCard } from "components/features/assets/AssetCard";
import { EmptyState } from "components/shared/EmptyState";
import { useStore } from "stores/store";
import { useAssetCollections } from "./useAssetCollections";

export interface RulesetAssetsProps {
  /** Edits an asset by hand; given only for the creator (#739). */
  onEditAsset?: (asset: Datasworn.Asset) => void;
  /** Removes an asset; given only for the creator (#739). */
  onRemoveAsset?: (asset: Datasworn.Asset) => void;
}

function AssetCardWithActions(props: {
  assetId: string;
  onEditAsset?: (asset: Datasworn.Asset) => void;
  onRemoveAsset?: (asset: Datasworn.Asset) => void;
}) {
  const { assetId, onEditAsset, onRemoveAsset } = props;
  const assetMap = useStore((store) => store.rules.assetMaps.assetMap);
  const asset = assetMap?.[assetId];
  const showActions = !!(onEditAsset || onRemoveAsset) && !!asset;

  return (
    <AssetCard
      assetId={assetId}
      disabled
      headerActions={
        showActions ? (
          <Box display={"flex"} alignItems={"center"}>
            {onEditAsset && asset ? (
              <IconButton
                color={"inherit"}
                aria-label={`Edit ${asset.name}`}
                onClick={() => onEditAsset(asset)}
                sx={{ minWidth: 44, minHeight: 44 }}
              >
                <EditIcon />
              </IconButton>
            ) : null}
            {onRemoveAsset && asset ? (
              <IconButton
                color={"inherit"}
                aria-label={`Remove ${asset.name}`}
                onClick={() => onRemoveAsset(asset)}
                sx={{ minWidth: 44, minHeight: 44 }}
              >
                <DeleteIcon />
              </IconButton>
            ) : null}
          </Box>
        ) : undefined
      }
    />
  );
}

function AssetCollection(props: {
  name: string;
  assetIds: string[];
  isFirst: boolean;
  onEditAsset?: (asset: Datasworn.Asset) => void;
  onRemoveAsset?: (asset: Datasworn.Asset) => void;
}) {
  const { name, assetIds, isFirst, onEditAsset, onRemoveAsset } = props;
  const headingId = useId();

  return (
    <Box
      component={"section"}
      aria-labelledby={headingId}
      sx={{
        px: 2,
        py: 2,
        borderTop: isFirst ? undefined : 1,
        borderColor: "divider",
      }}
    >
      <Typography
        variant={"subtitle1"}
        component={"h3"}
        id={headingId}
        fontFamily={(theme) => theme.fontFamilyTitle}
        sx={{ mb: 1.5 }}
      >
        {name}
      </Typography>
      <Grid container spacing={2}>
        {assetIds.map((assetId) => (
          <Grid item key={assetId} xs={12} md={6} lg={4}>
            <AssetCardWithActions
              assetId={assetId}
              onEditAsset={onEditAsset}
              onRemoveAsset={onRemoveAsset}
            />
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}

/**
 * The assets tab (#726): the asset cards under their collections'
 * headings. For the creator each card also carries Edit and Remove
 * icon buttons named for it in its header's top-right corner (#739).
 */
export function RulesetAssets(props: RulesetAssetsProps = {}) {
  const { onEditAsset, onRemoveAsset } = props;
  const collections = useAssetCollections();

  if (collections.length === 0) {
    return <EmptyState message={"No assets in this ruleset."} sx={{ py: 2 }} />;
  }

  return (
    <>
      {collections.map((collection, index) => (
        <AssetCollection
          key={collection.id}
          name={collection.name}
          assetIds={collection.assetIds}
          isFirst={index === 0}
          onEditAsset={onEditAsset}
          onRemoveAsset={onRemoveAsset}
        />
      ))}
    </>
  );
}
