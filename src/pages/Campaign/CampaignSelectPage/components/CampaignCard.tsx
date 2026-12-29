import {
  Box,
  Button,
  Card,
  CardActionArea,
  Chip,
  Stack,
  Typography,
} from "@mui/material";
import {
  CAMPAIGN_ROUTES,
  constructCampaignSheetPath,
} from "pages/Campaign/routes";
import { useEffect } from "react";
import { LinkComponent } from "components/shared/LinkComponent";
import { useStore } from "stores/store";
import { CampaignDocument } from "api-calls/campaign/_campaign.type";

export interface CampaignCardProps {
  campaign: CampaignDocument;
  campaignId: string;
  /** The ruleset's catalogue name, resolved by the campaigns home. */
  rulesetName?: string;
  /** The campaign opened last: a larger card, its Continue the filled primary. */
  hero?: boolean;
}

const NO_GMS: string[] = [];

const BUILT_IN_RULESET_NAMES: Record<string, string> = {
  classic: "Ironsworn",
  starforged: "Starforged",
};

export function CampaignCard(props: CampaignCardProps) {
  const { campaign, campaignId, rulesetName, hero = false } = props;

  const gmIds = campaign.gmIds ?? NO_GMS;
  const playerIds = campaign.users;

  const uid = useStore((store) => store.auth.uid);
  const loadUserDocuments = useStore((store) => store.users.loadUserDocuments);
  useEffect(() => {
    loadUserDocuments([...gmIds, ...(playerIds ?? [])]);
  }, [gmIds, playerIds, loadUserDocuments]);

  const gmNameString = useStore((store) => {
    const gmNames: string[] = [];
    gmIds.forEach((gmId) => {
      const displayName = store.users.userMap[gmId]?.doc?.displayName;
      if (displayName) {
        gmNames.push(displayName);
      }
    });
    return gmNames.join(", ");
  });

  const role = uid && gmIds.includes(uid) ? "GM" : "Player";
  const gmLine = gmIds.length === 0 ? "No GM yet" : `GM: ${gmNameString}`;
  const rulesetLabel =
    rulesetName ??
    (campaign.rulesetId
      ? (BUILT_IN_RULESET_NAMES[campaign.rulesetId] ?? campaign.rulesetId)
      : undefined);
  const campaignPath = constructCampaignSheetPath(
    campaignId,
    CAMPAIGN_ROUTES.SHEET
  );

  return (
    <Card elevation={hero ? 3 : 2} sx={{ height: "100%" }}>
      <Box display={"flex"} flexDirection={"column"} height={"100%"}>
        <CardActionArea
          component={LinkComponent}
          href={campaignPath}
          sx={{ textAlign: "left" }}
        >
          <Box p={2} pb={1}>
            <Typography
              variant={hero ? "h5" : "h6"}
              component={"p"}
              lineHeight={1.15}
            >
              {campaign.name}
            </Typography>
            <Stack
              direction={"row"}
              flexWrap={"wrap"}
              spacing={1}
              mt={1}
              useFlexGap
            >
              {rulesetLabel && <Chip size={"small"} label={rulesetLabel} />}
              <Chip size={"small"} variant={"outlined"} label={role} />
            </Stack>
            <Typography
              color={"textSecondary"}
              component={"p"}
              mt={1}
              sx={{
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
            >
              {gmLine}
            </Typography>
          </Box>
        </CardActionArea>
        <Box
          px={2}
          pb={2}
          mt={"auto"}
          display={"flex"}
          justifyContent={hero ? { xs: "stretch", sm: "flex-end" } : "flex-end"}
        >
          <Button
            component={LinkComponent}
            href={campaignPath}
            color={"primary"}
            variant={hero ? "contained" : "outlined"}
            size={"large"}
            sx={
              hero
                ? { width: { xs: "100%", sm: "auto" }, minWidth: { sm: 180 } }
                : undefined
            }
          >
            Continue
          </Button>
        </Box>
      </Box>
    </Card>
  );
}
