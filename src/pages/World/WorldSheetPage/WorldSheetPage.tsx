import { Button, LinearProgress, Stack } from "@mui/material";
import { WorldSheet } from "components/features/worlds/WorldSheet";
import { useConfirm } from "material-ui-confirm";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useSyncStore } from "./hooks/useSyncStore";
import { useEffect, useState } from "react";
import { BreakContainer } from "components/shared/BreakContainer";
import { WORLD_ROUTES, constructWorldPath } from "../routes";
import { PageContent, PageHeader } from "components/shared/Layout";
import { StyledTab, StyledTabs } from "components/shared/StyledTabs";
import DeleteIcon from "@mui/icons-material/Delete";
import DownloadIcon from "@mui/icons-material/Download";
import { ExportDialog } from "components/features/export/ExportDialog";
import { WorldExporter } from "services/export/exporters/exportWorld";
import { Exporter } from "services/export";
import { NPCSection } from "components/features/worlds/NPCSection";
import { Head } from "providers/HeadProvider/Head";
import { useStore } from "stores/store";
import { LoreSection } from "components/features/worlds/Lore";
import { EmptyState } from "components/shared/EmptyState";
import { LinkComponent } from "components/shared/LinkComponent";
import { useUpdateQueryStringValueWithoutNavigation } from "hooks/useUpdateQueryStringValueWithoutNavigation";
import { useWorldPermissions } from "components/features/worlds/useWorldPermissions";
import { LocationsSection } from "components/features/worlds/Locations";
import { PlotStepsSection } from "components/features/worlds/PlotSteps";
import { getIsWorldGM } from "api-calls/world/getIsWorldGM";

enum TABS {
  DETAILS = "details",
  LOCATIONS = "locations",
  NPCS = "npcs",
  LORE = "lore",
  PLOT_STEPS = "plot-steps",
}

export function WorldSheetPage() {
  useSyncStore();

  const { showGMFields } = useWorldPermissions();

  const [searchParams] = useSearchParams();
  const [selectedTab, setSelectedTab] = useState<TABS>(
    (searchParams.get("tab") as TABS) ?? TABS.DETAILS
  );
  useUpdateQueryStringValueWithoutNavigation("tab", selectedTab);
  const handleTabChange = (tab: TABS) => {
    setSelectedTab(tab);
  };

  const worldId = useStore((store) => store.worlds.currentWorld.currentWorldId);
  const world = useStore((store) => store.worlds.currentWorld.currentWorld);
  const canEdit = useStore(
    (store) =>
      store.worlds.currentWorld.currentWorld?.ownerIds.includes(
        store.auth.uid
      ) ?? false
  );
  const isLoading = useStore((store) => store.worlds.loading);

  const confirm = useConfirm();
  const navigate = useNavigate();
  const deleteWorld = useStore((store) => store.worlds.deleteWorld);

  const [syncLoading, setSyncLoading] = useState(true);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const userId = useStore((store) => store.auth.uid);
  const currentCampaign = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign
  );

  // Plot steps are GM-only (ticket #370, decision #394), so the tab
  // follows the same rule the database enforces: a world GM is an
  // owner or a GM of a campaign linked to this world. showGMFields
  // is not that rule -- it stays on for every co-op member and off
  // for a linked campaign's GM arriving without the world. The
  // loaded campaign answers at once when there is one; the fetched
  // linked-campaign check covers a direct visit or reload, where no
  // campaign is loaded at all.
  const isLoadedCampaignGM =
    currentCampaign?.worldId === worldId &&
    (currentCampaign?.gmIds?.includes(userId) ?? false);
  const [isLinkedCampaignGM, setIsLinkedCampaignGM] = useState(false);
  useEffect(() => {
    let live = true;
    if (worldId && userId && !canEdit && !isLoadedCampaignGM) {
      getIsWorldGM(worldId, userId)
        .then((value) => {
          if (live) {
            setIsLinkedCampaignGM(value);
          }
        })
        .catch(() => {
          if (live) {
            setIsLinkedCampaignGM(false);
          }
        });
    } else {
      setIsLinkedCampaignGM(false);
    }
    return () => {
      live = false;
    };
  }, [worldId, userId, canEdit, isLoadedCampaignGM]);
  const isWorldGM = canEdit || isLoadedCampaignGM || isLinkedCampaignGM;
  // A ?tab=plot-steps visit by anyone else (a player, or a GM whose
  // fetched check has not landed yet) falls back to World Details
  // instead of a blank content area under the tabs.
  const effectiveTab =
    selectedTab === TABS.PLOT_STEPS && !isWorldGM ? TABS.DETAILS : selectedTab;

  useEffect(() => {
    const timeout = setTimeout(() => {
      setSyncLoading(false);
    }, 2 * 1000);

    return () => {
      clearTimeout(timeout);
    };
  }, []);

  if (isLoading || (!world && syncLoading)) {
    return <LinearProgress />;
  }

  if (!world || !worldId) {
    return (
      <>
        <Head title={"World not Found"} />
        <PageHeader />
        <PageContent isPaper>
          <EmptyState
            isPageTitle
            showImage
            title={"World not Found"}
            message={
              "Please return to the world selection page to choose a world"
            }
            callToAction={
              <Button
                LinkComponent={LinkComponent}
                href={constructWorldPath(WORLD_ROUTES.SELECT)}
                variant={"contained"}
                size={"large"}
              >
                Select a World
              </Button>
            }
          />
        </PageContent>
      </>
    );
  }

  const handleDeleteClick = () => {
    confirm({
      title: `Delete ${world.name}`,
      description:
        "Are you sure you want to delete this world? It will be deleted from ALL of your characters and campaigns. This cannot be undone.",
      confirmationText: "Delete",
      confirmationButtonProps: {
        variant: "contained",
        color: "error",
      },
    })
      .then(() => {
        deleteWorld(worldId)
          .then(() => {
            navigate(constructWorldPath(WORLD_ROUTES.SELECT));
          })
          .catch(() => {});
      })
      .catch(() => {});
  };

  return (
    <>
      <Head title={world.name} description={`World page for ${world.name}`} />
      <PageHeader
        label={world.name}
        actions={
          <Stack direction="row" spacing={1}>
            <Button
              color={"inherit"}
              variant={"outlined"}
              onClick={() => setExportDialogOpen(true)}
              endIcon={<DownloadIcon />}
            >
              Export
            </Button>
            {showGMFields && (
              <Button
                color={"inherit"}
                variant={"outlined"}
                onClick={() => handleDeleteClick()}
                endIcon={<DeleteIcon />}
              >
                Delete World
              </Button>
            )}
          </Stack>
        }
      />
      <PageContent isPaper>
        <BreakContainer>
          <StyledTabs
            value={effectiveTab}
            onChange={(evt, value) => handleTabChange(value)}
            indicatorColor="primary"
            centered
            variant={"standard"}
            sx={(theme) => ({
              borderTopRightRadius: theme.shape.borderRadius,
              borderTopLeftRadius: theme.shape.borderRadius,
            })}
          >
            <StyledTab value={TABS.DETAILS} label={"World Details"} />
            <StyledTab value={TABS.LOCATIONS} label={"Locations"} />
            <StyledTab value={TABS.NPCS} label={"NPCs"} />
            <StyledTab value={TABS.LORE} label={"Lore"} />
            {isWorldGM && (
              <StyledTab value={TABS.PLOT_STEPS} label={"Plot steps"} />
            )}
          </StyledTabs>
        </BreakContainer>
        {effectiveTab === TABS.DETAILS && <WorldSheet canEdit={canEdit} />}
        {effectiveTab === TABS.LOCATIONS && (
          <BreakContainer
            sx={(theme) => ({
              backgroundColor: theme.palette.background.paperInlay,
              flexGrow: 1,
            })}
          >
            <LocationsSection
              showHiddenTag
              openNPCTab={() => setSelectedTab(TABS.NPCS)}
            />
          </BreakContainer>
        )}
        {effectiveTab === TABS.NPCS && (
          <BreakContainer
            sx={(theme) => ({
              backgroundColor: theme.palette.background.paperInlay,
              flexGrow: 1,
            })}
          >
            <NPCSection showHiddenTag />
          </BreakContainer>
        )}
        {effectiveTab === TABS.LORE && (
          <BreakContainer
            sx={(theme) => ({
              backgroundColor: theme.palette.background.paperInlay,
              flexGrow: 1,
            })}
          >
            <LoreSection showHiddenTag />
          </BreakContainer>
        )}
        {effectiveTab === TABS.PLOT_STEPS && isWorldGM && (
          <BreakContainer
            sx={(theme) => ({
              backgroundColor: theme.palette.background.paperInlay,
              flexGrow: 1,
            })}
          >
            <PlotStepsSection />
          </BreakContainer>
        )}
      </PageContent>
      <ExportDialog
        open={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
        title={`Export ${world.name}`}
        filenameStem={`world-${world.name || worldId}`.replace(/\s+/g, "-").toLowerCase()}
        appVersion={APP_VERSION}
        source={{ type: "world", id: worldId }}
        options={[{ key: "world", label: "World" }]}
        buildExporters={(keys): Exporter[] =>
          keys.has("world") ? [new WorldExporter({ worldId, userId })] : []
        }
        autoStart
      />
    </>
  );
}
