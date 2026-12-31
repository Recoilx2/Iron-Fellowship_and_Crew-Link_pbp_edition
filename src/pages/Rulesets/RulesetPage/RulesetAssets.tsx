import {
  Box,
  Button,
  Chip,
  Grid,
  IconButton,
  Typography,
} from "@mui/material";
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
  /**
   * Removes an asset; given only for the creator (#739). On a retired
   * card it removes the asset for good once nobody holds it (#762).
   */
  onRemoveAsset?: (asset: Datasworn.Asset) => void;
  /** The ruleset's retired asset ids (#772), listed apart at the end. */
  retiredAssetIds?: string[];
  /** Restores a retired asset; given only for the creator (#772). */
  onRestoreAsset?: (asset: Datasworn.Asset) => void;
  /** The asset being restored, if any (#772). */
  restoringAssetId?: string | null;
  /** Why a restore was refused, shown under the Retired heading (#772). */
  restoreError?: string;
}

function AssetCardWithActions(props: {
  assetId: string;
  onEditAsset?: (asset: Datasworn.Asset) => void;
  onRemoveAsset?: (asset: Datasworn.Asset) => void;
  retired?: boolean;
  onRestoreAsset?: (asset: Datasworn.Asset) => void;
  restoreBusy?: boolean;
}) {
  const {
    assetId,
    onEditAsset,
    onRemoveAsset,
    retired = false,
    onRestoreAsset,
    restoreBusy = false,
  } = props;
  const assetMap = useStore((store) => store.rules.assetMaps.assetMap);
  const asset = assetMap?.[assetId];
  const showActions = !retired && !!(onEditAsset || onRemoveAsset) && !!asset;

  return (
    <AssetCard
      assetId={assetId}
      disabled
      actions={
        retired && asset ? (
          <Box
            display={"flex"}
            alignItems={"center"}
            justifyContent={"flex-end"}
            flexWrap={"wrap"}
            gap={1}
            sx={{ width: "100%" }}
          >
            <Chip label={"Retired"} />
            {onRestoreAsset ? (
              <Button
                variant={"outlined"}
                aria-label={`Restore ${asset.name}`}
                disabled={restoreBusy}
                onClick={() => onRestoreAsset(asset)}
                sx={{ minHeight: 44, minWidth: 44 }}
              >
                Restore
              </Button>
            ) : null}
            {onRemoveAsset ? (
              <Button
                variant={"text"}
                color={"error"}
                aria-label={`Remove ${asset.name}`}
                onClick={() => onRemoveAsset(asset)}
                sx={{ minHeight: 44, minWidth: 44 }}
              >
                Remove
              </Button>
            ) : null}
          </Box>
        ) : undefined
      }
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
  retired?: boolean;
  onRestoreAsset?: (asset: Datasworn.Asset) => void;
  restoringAssetId?: string | null;
  errorText?: string;
}) {
  const {
    name,
    assetIds,
    isFirst,
    onEditAsset,
    onRemoveAsset,
    retired = false,
    onRestoreAsset,
    restoringAssetId,
    errorText,
  } = props;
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
      {errorText ? (
        <Typography color={"error"} role={"alert"} sx={{ mb: 1.5 }}>
          {errorText}
        </Typography>
      ) : null}
      <Grid container spacing={2}>
        {assetIds.map((assetId) => (
          <Grid item key={assetId} xs={12} md={6} lg={4}>
            <AssetCardWithActions
              assetId={assetId}
              onEditAsset={onEditAsset}
              onRemoveAsset={onRemoveAsset}
              retired={retired}
              onRestoreAsset={onRestoreAsset}
              restoreBusy={restoringAssetId === assetId}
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
 * Retired assets (#772) are listed apart at the end under Retired,
 * dimmed with a Retired chip and, for the creator, Restore and a red
 * text Remove beside it (#762): removing one still refused while
 * someone holds it, and deleting it for good once nobody does.
 */
export function RulesetAssets(props: RulesetAssetsProps = {}) {
  const {
    onEditAsset,
    onRemoveAsset,
    retiredAssetIds = [],
    onRestoreAsset,
    restoringAssetId,
    restoreError,
  } = props;
  const collections = useAssetCollections();
  const retired = new Set(retiredAssetIds);
  const listedAssetIds = new Set(
    collections.flatMap((collection) => collection.assetIds),
  );
  const retiredIds = retiredAssetIds.filter((id) => listedAssetIds.has(id));
  const visibleCollections = collections
    .map((collection) => ({
      ...collection,
      assetIds: collection.assetIds.filter((id) => !retired.has(id)),
    }))
    .filter((collection) => collection.assetIds.length > 0);

  if (visibleCollections.length === 0 && retiredIds.length === 0) {
    return <EmptyState message={"No assets in this ruleset."} sx={{ py: 2 }} />;
  }

  return (
    <>
      {visibleCollections.map((collection, index) => (
        <AssetCollection
          key={collection.id}
          name={collection.name}
          assetIds={collection.assetIds}
          isFirst={index === 0}
          onEditAsset={onEditAsset}
          onRemoveAsset={onRemoveAsset}
        />
      ))}
      {retiredIds.length > 0 ? (
        <AssetCollection
          name={"Retired"}
          assetIds={retiredIds}
          isFirst={false}
          retired
          onRemoveAsset={onRemoveAsset}
          onRestoreAsset={onRestoreAsset}
          restoringAssetId={restoringAssetId}
          errorText={restoreError}
        />
      ) : null}
    </>
  );
}
