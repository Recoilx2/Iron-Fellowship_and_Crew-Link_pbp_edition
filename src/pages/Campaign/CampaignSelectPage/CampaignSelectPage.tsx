import {
  Box,
  Button,
  Hidden,
  LinearProgress,
  Alert,
  AlertTitle,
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
import { FooterFab } from "components/shared/Layout/FooterFab";

export function CampaignSelectPage() {
  const sortedCampaignIds = useStore((store) =>
    Object.keys(store.campaigns.campaignMap).sort((key1, key2) => {
      const name1 = store.campaigns.campaignMap[key1].name;
      const name2 = store.campaigns.campaignMap[key2].name;

      if (name1 < name2) {
        return -1;
      } else if (name1 > name2) {
        return 1;
      }
      return 0;
    })
  );
  const campaignMap = useStore((store) => store.campaigns.campaignMap);
  const loading = useStore((store) => store.campaigns.loading);
  const error = useStore((store) => store.campaigns.error);

  const appName = useAppName();
  const newCampaignPath = constructCampaignPath(CAMPAIGN_ROUTES.NEW);

  if (loading) {
    return <LinearProgress color={"primary"} />;
  }

  return (
    <>
      <Head
        title={"Your Campaigns"}
        description={`A list of all the campaigns you have joined in ${appName}`}
      />
      <PageHeader
        label={"Your Campaigns"}
        actions={
          <Hidden smDown>
            <Button
              LinkComponent={LinkComponent}
              href={newCampaignPath}
              color={"primary"}
              variant={"contained"}
              endIcon={<CreateCampaignIcon aria-hidden />}
            >
              New campaign
            </Button>
          </Hidden>
        }
      />
      <PageContent isPaper={sortedCampaignIds.length === 0}>
        {error && (
          <Alert severity="error">
            <AlertTitle>Error Loading Campaigns</AlertTitle>
            {error}
          </Alert>
        )}
        {sortedCampaignIds.length === 0 ? (
          <EmptyState
            showImage
            title={"No Campaigns Found"}
            message={
              "Campaigns allow you to share tracks, worlds, and more between guides and players"
            }
            callToAction={
              <Button
                LinkComponent={LinkComponent}
                href={newCampaignPath}
                variant={"contained"}
                endIcon={<CreateCampaignIcon />}
              >
                New campaign
              </Button>
            }
          />
        ) : (
          <Box
            component={"ul"}
            display={"grid"}
            gridTemplateColumns={"repeat(12, 1fr)"}
            gap={2}
            pl={0}
            my={0}
            sx={{ listStyle: "none" }}
          >
            {sortedCampaignIds.map((campaignId) => (
              <Box
                component={"li"}
                gridColumn={{
                  xs: "span 12",
                  sm: "span 6",
                  md: "span 4",
                }}
                key={campaignId}
              >
                <CampaignCard
                  campaignId={campaignId}
                  campaign={campaignMap[campaignId]}
                />
              </Box>
            ))}
          </Box>
        )}
      </PageContent>

      <Hidden smUp>
        <Box height={80} />
      </Hidden>
      <Hidden smUp>
        <FooterFab
          component={LinkComponent}
          href={newCampaignPath}
          color={"primary"}
          aria-label={"New campaign"}
        >
          <CreateCampaignIcon />
        </FooterFab>
      </Hidden>
    </>
  );
}
