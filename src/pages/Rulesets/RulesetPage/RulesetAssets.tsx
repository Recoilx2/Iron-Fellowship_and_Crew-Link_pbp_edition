import { Box, Grid, Typography } from "@mui/material";
import { useId } from "react";
import { AssetCard } from "components/features/assets/AssetCard";
import { EmptyState } from "components/shared/EmptyState";
import { useAssetCollections } from "./useAssetCollections";

function AssetCollection(props: {
  name: string;
  assetIds: string[];
  isFirst: boolean;
}) {
  const { name, assetIds, isFirst } = props;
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
            <AssetCard assetId={assetId} disabled />
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}

/** The assets tab (#726): the asset cards under their collections' headings. */
export function RulesetAssets() {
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
        />
      ))}
    </>
  );
}
