import { useStore } from "stores/store";
import { useSyncStore } from "./hooks/useSyncStore";
import { useEffect, useState } from "react";
import { Alert, Box, Button, LinearProgress, Stack } from "@mui/material";
import { PageContent, PageHeader } from "components/shared/Layout";
import { EmptyState } from "components/shared/EmptyState";
import { LinkComponent } from "components/shared/LinkComponent";
import { CAMPAIGN_ROUTES, constructCampaignPath } from "../routes";
import { Head } from "providers/HeadProvider/Head";
import { SectionWithSidebar } from "components/shared/Layout/SectionWithSidebar";
import { Sidebar } from "pages/Character/CharacterSheetPage/components/Sidebar";
import { useCampaignType } from "hooks/useCampaignType";
import { CampaignContent } from "./components/CampaignContent";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { CampaignSettingsMenu } from "./components/CampaignSettingsMenu";
import { CampaignMoveOracleButtons } from "./components/CampaignMoveOracleButtons";
import { PartyPanel } from "./components/PartyPanel/PartyPanel";
import { InviteUsersDialog } from "./components/InviteUsersDialog";
import { GMAssistant, GMAssistantDockProvider } from "./components/GMAssistant";

export function CampaignPage() {
  useSyncStore();

  const loading = useStore((store) => store.campaigns.loading);
  const campaignName = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign?.name
  );
  const isCampaignLoaded = useStore(
    (store) => !!store.campaigns.currentCampaign.currentCampaign
  );
  const hasGuide =
    useStore(
      (store) => store.campaigns.currentCampaign.currentCampaign?.gmIds ?? []
    ).length > 0;
  const rulesetLoadError = useStore((store) => store.rules.rulesetLoadError);
  const campaignRulesetId = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign?.rulesetId
  );
  const setRuleset = useStore((store) => store.rules.setRuleset);
  const { showGuidedPlayerView, campaignType } = useCampaignType();
  const [syncLoading, setSyncLoading] = useState(true);
  useEffect(() => {
    const timeout = setTimeout(() => {
      setSyncLoading(false);
    }, 2 * 1000);

    return () => {
      clearTimeout(timeout);
    };
  }, []);

  const [inviteUsersDialogOpen, setInviteUsersDialogOpen] =
    useState<boolean>(false);

  const uid = useStore((store) => store.auth.uid);
  const updateCampaignGuide = useStore(
    (store) => store.campaigns.currentCampaign.updateCampaignGM
  );

  if (loading || (!isCampaignLoaded && syncLoading)) {
    return <LinearProgress />;
  }

  if (!isCampaignLoaded) {
    return (
      <>
        <Head title={"Campaign not Found"} />
        <PageHeader />
        <PageContent isPaper>
          <EmptyState
            isPageTitle
            title={"Campaign not Found"}
            message={"Please try again from the campaign selection page"}
            showImage
            callToAction={
              <Button
                LinkComponent={LinkComponent}
                href={constructCampaignPath(CAMPAIGN_ROUTES.SELECT)}
                variant={"contained"}
                size={"large"}
              >
                Campaign Select
              </Button>
            }
          />
        </PageContent>
      </>
    );
  }

  // A campaign whose ruleset file is gone must not play by another
  // ruleset's rules in silence (#298): the store records the catalogue's
  // message, and this page shows it instead of the campaign.
  if (rulesetLoadError) {
    return (
      <>
        <Head title={"Ruleset could not be loaded"} />
        <PageHeader label={campaignName ?? ""} />
        <PageContent isPaper>
          <Stack spacing={2}>
            <Alert severity={"error"}>{rulesetLoadError}</Alert>
            <Box>
              <Button
                variant={"outlined"}
                type={"button"}
                disabled={!campaignRulesetId}
                onClick={() => {
                  if (campaignRulesetId) {
                    setRuleset(campaignRulesetId).catch(() => {});
                  }
                }}
              >
                Retry
              </Button>
            </Box>
          </Stack>
        </PageContent>
      </>
    );
  }

  const showMovesAndOracles = !(
    campaignType === CampaignType.Solo || showGuidedPlayerView
  );

  return (
    <GMAssistantDockProvider>
      <Head
        title={campaignName ?? ""}
        description={`Campaign ${campaignName ?? ""}`}
      />
      <PageHeader
        label={campaignName ?? ""}
        actions={
          <Stack direction={"row"} flexWrap={"wrap"} spacing={1}>
            {campaignType !== CampaignType.Solo && (
              <Button
                variant={"contained"}
                onClick={() => setInviteUsersDialogOpen(true)}
              >
                Invite Players
              </Button>
            )}
            {campaignType === CampaignType.Guided && !hasGuide && (
              <Button
                variant={"outlined"}
                color={"inherit"}
                onClick={() => updateCampaignGuide(uid)}
              >
                Mark self as Guide
              </Button>
            )}
            <CampaignSettingsMenu />
            {/* GM-only: renders nothing for players. The header stays
                above every campaign tab, so the button is one step away
                from chat and the campaign's world screens alike. */}
            <GMAssistant />
          </Stack>
        }
      />
      <PageContent
        viewHeight
        isPaper
        sx={{
          pb: { xs: 14, md: 2 },
          pt: { xs: 0, md: 2 },
        }}
      >
        <SectionWithSidebar
          respectUserSetting
          sidebar={
            // The party panel (#345) sits above the moves and oracles
            // for every campaign type; where those are hidden (solo
            // campaigns, the guided-player view) it shows alone. It is
            // composed here, not added to the shared Sidebar, which the
            // character sheet also uses unchanged.
            <Stack spacing={2} sx={{ height: "100%", minHeight: 0 }}>
              <PartyPanel />
              {showMovesAndOracles && (
                <Box
                  sx={{
                    flexGrow: 1,
                    minHeight: 0,
                    display: "flex",
                    flexDirection: "column",
                    "& > *": { minHeight: 0 },
                  }}
                >
                  <Sidebar />
                </Box>
              )}
            </Stack>
          }
          mainContent={
            <CampaignContent
              openInviteDialog={() => setInviteUsersDialogOpen(true)}
            />
          }
        />
        <CampaignMoveOracleButtons showFabs={showMovesAndOracles} />
      </PageContent>
      <InviteUsersDialog
        open={inviteUsersDialogOpen}
        onClose={() => setInviteUsersDialogOpen(false)}
      />
    </GMAssistantDockProvider>
  );
}
