import { Datasworn } from "@datasworn-community/core";
import { Box, Chip, Tooltip, Typography } from "@mui/material";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import GroupIcon from "@mui/icons-material/Group";

export interface AssetNameAndDescriptionProps {
  asset: Datasworn.Asset;
  showSharedIcon?: boolean;
  /** The character advanced out of this asset (#1389). */
  completed?: boolean;
}

export function AssetNameAndDescription(props: AssetNameAndDescriptionProps) {
  const { asset, showSharedIcon, completed } = props;

  return (
    <>
      <Box
        display={"flex"}
        alignItems={"center"}
        justifyContent={"space-between"}
      >
        <Box display={"flex"} alignItems={"center"} flexWrap={"wrap"} gap={1}>
          <Typography
            variant={"h5"}
            component={"h3"}
            fontFamily={(theme) => theme.fontFamilyTitle}
          >
            {asset.name}
          </Typography>
          {completed && <Chip size={"small"} label={"Completed"} />}
        </Box>
        {asset.shared && showSharedIcon && (
          <Tooltip title={"Shared"}>
            <GroupIcon color={"primary"} />
          </Tooltip>
        )}
      </Box>
      {asset.requirement && (
        <Box color={(theme) => theme.palette.text.secondary}>
          <MarkdownRenderer inheritColor markdown={asset.requirement} />
        </Box>
      )}
    </>
  );
}
