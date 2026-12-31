import {
  Box,
  Button,
  LinearProgress,
  Alert,
  AlertTitle,
  Stack,
  Typography,
} from "@mui/material";
import { EmptyState } from "components/shared/EmptyState/EmptyState";
import { LinkComponent } from "components/shared/LinkComponent";
import { CAMPAIGN_ROUTES, constructCampaignPath } from "../routes";
import CreateCampaignIcon from "@mui/icons-material/GroupAdd";
import { PageContent, PageHeader } from "components/shared/Layout";
import { CampaignCard } from "./components/CampaignCard";
import { Head } from "providers/HeadProvider/Head";
import { useStore } from "stores/store";
import { useAppName } from "hooks/useAppName";
import { useRulesetCatalogue } from "hooks/useRulesetCatalogue";
import { readLastOpenedCampaignId } from "../lastOpenedCampaign";

/**
 * The campaigns home (#749): the same screen at / (signed in) and at
 * /campaigns. The campaign opened last on this device leads in a hero
 * card; the rest follow, the ones you run before the ones you play in.
 */
export function CampaignSelectPage() {
  const uid = useStore((store) => store.auth.uid);
  const displayName = useStore((store) => store.auth.user?.displayName);
  const campaignMap = useStore((store) => store.campaigns.campaignMap);
  const loading = useStore((store) => store.campaigns.loading);
  const error = useStore((store) => store.campaigns.error);
  const { entries } = useRulesetCatalogue();

  const appName = useAppName();
  const newCampaignPath = constructCampaignPath(CAMPAIGN_ROUTES.NEW);
  const greeting = `Welcome back, ${displayName || "there"}`;

  const sortedCampaignIds = Object.keys(campaignMap).sort((key1, key2) => {
    const name1 = campaignMap[key1].name;
    const name2 = campaignMap[key2].name;

    if (name1 < name2) {
      return -1;
    } else if (name1 > name2) {
      return 1;
    }
    return 0;
  });

  // A recorded campaign that is no longer in the loaded campaigns -
  // left, or another person's device record - leads nothing.
  const lastOpenedId = readLastOpenedCampaignId();
  const heroId =
    lastOpenedId && campaignMap[lastOpenedId] ? lastOpenedId : undefined;

  const isRunByUser = (campaignId: string) =>
    !!uid && (campaignMap[campaignId].gmIds ?? []).includes(uid);

  const runIds = sortedCampaignIds.filter(
    (campaignId) => campaignId !== heroId && isRunByUser(campaignId)
  );
  const playIds = sortedCampaignIds.filter(
    (campaignId) => campaignId !== heroId && !isRunByUser(campaignId)
  );

  const rulesetNameFor = (campaignId: string) => {
    const rulesetId = campaignMap[campaignId].rulesetId;
    return entries?.find((entry) => entry.id === rulesetId)?.name;
  };

  if (loading) {
    return <LinearProgress color={"primary"} />;
  }

  const renderCard = (campaignId: string, hero = false) => (
    <CampaignCard
      key={campaignId}
      campaignId={campaignId}
      campaign={campaignMap[campaignId]}
      rulesetName={rulesetNameFor(campaignId)}
      hero={hero}
    />
  );

  const renderGroup = (title: string, campaignIds: string[]) =>
    campaignIds.length === 0 ? null : (
      <Box component={"section"}>
        <Typography
          variant={"h5"}
          component={"h2"}
          fontFamily={(theme) => theme.fontFamilyTitle}
          mb={2}
        >
          {title}
        </Typography>
        <Box
          component={"ul"}
          display={"grid"}
          gridTemplateColumns={"repeat(12, 1fr)"}
          gap={2}
          pl={0}
          my={0}
          sx={{ listStyle: "none" }}
        >
          {campaignIds.map((campaignId) => (
            <Box
              component={"li"}
              gridColumn={{
                xs: "span 12",
                sm: "span 6",
                md: "span 4",
              }}
              key={campaignId}
            >
              {renderCard(campaignId)}
            </Box>
          ))}
        </Box>
      </Box>
    );

  return (
    <>
      <Head
        title={"Your Campaigns"}
        description={`A list of all the campaigns you have joined in ${appName}`}
      />
      <PageHeader
        label={greeting}
        actions={
          <Box sx={{ display: { xs: "none", sm: "block" } }}>
            <Button
              component={LinkComponent}
              href={newCampaignPath}
              color={"primary"}
              variant={"outlined"}
              endIcon={<CreateCampaignIcon aria-hidden />}
            >
              New campaign
            </Button>
          </Box>
        }
      />
      <PageContent setup isPaper={sortedCampaignIds.length === 0}>
        {error && (
          <Alert severity="error">
            <AlertTitle>Error Loading Campaigns</AlertTitle>
            {error}
          </Alert>
        )}
        {sortedCampaignIds.length === 0 ? (
          <EmptyState
            showImage
            title={"No campaigns yet"}
            message={
              "A campaign is where you play together: it holds your " +
              "characters, tracks and world under one ruleset, for one " +
              "adventure you share."
            }
            callToAction={
              <Button
                component={LinkComponent}
                href={newCampaignPath}
                variant={"contained"}
                endIcon={<CreateCampaignIcon />}
              >
                New campaign
              </Button>
            }
          />
        ) : (
          <Stack spacing={4} pt={1}>
            {heroId && renderCard(heroId, true)}
            {renderGroup("Your campaigns", runIds)}
            {renderGroup("Campaigns you play in", playIds)}
            <Box sx={{ display: { xs: "block", sm: "none" } }}>
              <Button
                component={LinkComponent}
                href={newCampaignPath}
                color={"primary"}
                variant={"outlined"}
                sx={{
                  borderStyle: "dashed",
                  borderWidth: 2,
                  py: 2,
                  width: "100%",
                }}
              >
                <Stack alignItems={"center"} spacing={0.5}>
                  <CreateCampaignIcon aria-hidden />
                  <span>New campaign</span>
                </Stack>
              </Button>
            </Box>
          </Stack>
        )}
      </PageContent>
    </>
  );
}
