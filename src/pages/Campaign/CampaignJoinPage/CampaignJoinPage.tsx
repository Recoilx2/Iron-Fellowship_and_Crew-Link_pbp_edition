import { Button, CircularProgress, LinearProgress } from "@mui/material";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { EmptyState } from "components/shared/EmptyState/EmptyState";
import {
  CAMPAIGN_ROUTES,
  constructCampaignPath,
  constructCampaignSheetPath,
} from "../routes";
import { PageContent, PageHeader } from "components/shared/Layout";
import { Head } from "providers/HeadProvider/Head";
import { useStore } from "stores/store";
import { useAppName } from "hooks/useAppName";
import { shownReference } from "functions/errorReference";
import { withReference } from "components/shared/Conversation/conversationFailure";

export function CampaignJoinPage() {
  const { campaignId } = useParams();
  const uid = useStore((store) => store.auth.uid);
  const navigate = useNavigate();

  const [campaign, setCampaign] = useState<{ id: string; name: string }>();
  const previewCampaign = useStore((store) => store.campaigns.previewCampaign);
  const [getCampaignLoading, setGetCampaignLoading] = useState(true);
  const [getCampaignError, setGetCampaignError] = useState<string>();

  useEffect(() => {
    if (campaignId && uid) {
      previewCampaign(campaignId)
        .then((preview) => {
          setGetCampaignLoading(false);
          setCampaign(preview);
        })
        .catch((e) => {
          setGetCampaignLoading(false);
          setGetCampaignError(
            typeof e === "string" ? e : "We could not load this campaign."
          );
        });
    }
  }, [previewCampaign, campaignId, uid]);

  const joinCampaign = useStore((store) => store.campaigns.joinCampaign);
  const getCampaign = useStore((store) => store.campaigns.getCampaign);
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState<string>();

  const campaigns = useStore((store) => store.campaigns.campaignMap);

  const handleJoinCampaign = () => {
    if (campaignId && uid && !joinLoading) {
      setJoinLoading(true);
      setJoinError(undefined);
      joinCampaign(campaignId)
        .then(() => {
          // Read the campaign directly rather than waiting for the live
          // campaign list, so a just-joined player lands in the campaign
          // at once (#721).
          return getCampaign(campaignId);
        })
        .then(() => {
          navigate(
            constructCampaignSheetPath(campaignId, CAMPAIGN_ROUTES.SHEET)
          );
        })
        .catch((e) => {
          const ref = shownReference(e);
          setJoinError(withReference("We could not join this campaign.", ref));
        })
        .finally(() => setJoinLoading(false));
    }
  };

  const appName = useAppName();

  if (getCampaignLoading || !campaignId) {
    return (
      <LinearProgress
        sx={{
          width: "100vw",
          position: "absolute",
          left: 0,
          marginTop: -3,
        }}
      />
    );
  }

  if (getCampaignError) {
    return (
      <EmptyState
        isPageTitle
        title={"Error loading Campaign"}
        message={getCampaignError}
        showImage
        callToAction={
          <Button
            size={"large"}
            variant={"contained"}
            component={Link}
            to={constructCampaignPath(CAMPAIGN_ROUTES.SELECT)}
          >
            Go to your Campaigns
          </Button>
        }
      />
    );
  }

  if (!campaign) return null;

  if (uid && campaigns && campaigns[campaignId]?.users.includes(uid)) {
    return (
      <Navigate
        to={constructCampaignSheetPath(campaignId, CAMPAIGN_ROUTES.SHEET)}
      />
    );
  }

  return (
    <>
      <Head
        title={`Join ${campaign.name}`}
        description={`Join your group and begin your adventure on ${appName}`}
      />
      <PageHeader label={"Join " + campaign.name} />
      <PageContent isPaper setup>
        <EmptyState
          title={`Join the fun`}
          message={
            joinError ?? "Find your group and begin your journey"
          }
          showImage
          callToAction={
            <Button
              size={"large"}
              variant={"contained"}
              onClick={() => handleJoinCampaign()}
              disabled={joinLoading}
              startIcon={
                joinLoading ? (
                  <CircularProgress size={20} color="inherit" />
                ) : undefined
              }
            >
              {joinLoading ? "Joining…" : `Join ${campaign.name}`}
            </Button>
          }
        />
      </PageContent>
    </>
  );
}
