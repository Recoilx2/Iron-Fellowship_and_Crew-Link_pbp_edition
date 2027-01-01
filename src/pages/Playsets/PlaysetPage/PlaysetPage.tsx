import { Alert, Button, Container } from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useConfirm } from "material-ui-confirm";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageLoadingBar } from "components/shared/PageLoadingBar";
import { EmptyState } from "components/shared/EmptyState";
import { getPlaysetRow } from "api-calls/playsets/getPlaysetRow";
import { updatePlayset } from "api-calls/playsets/updatePlayset";
import { deletePlayset } from "api-calls/playsets/deletePlayset";
import { countPlaysetCampaignWorlds } from "api-calls/playsets/countPlaysetCampaignWorlds";
import type {
  PlaysetContentFilter,
  PlaysetTableRow,
} from "api-calls/playsets/_getRef";
import { basePaths, BASE_ROUTES } from "routes";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";
import { ExportDialog } from "components/features/export/ExportDialog";
import { PlaysetExporter } from "services/export/exporters/exportPlayset";
import type { Exporter } from "services/export";
import { PlaysetHeader } from "./PlaysetHeader";
import { PlaysetContent, type SectionKey } from "./PlaysetContent";

type PageState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "failed" }
  | { status: "ready"; playset: PlaysetTableRow };

/**
 * One adventure's page (#362, #734): its header (name and
 * description, one main action, the creator's actions) over its
 * content area (the introduction and below). Every signed-in user
 * reads the name, description and introduction and may start a
 * campaign from the adventure (#391); only the creator edits them
 * or deletes the adventure, which returns to the adventures list.
 */
export function PlaysetPage() {
  const { playsetId } = useParams();
  const uid = useStore((store) => store.auth.uid);
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [pageState, setPageState] = useState<PageState>({ status: "loading" });
  const [deleting, setDeleting] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);
  // The count Delete found campaigns using this adventure with (#833):
  // while set, the header's explanation dialog offers Archive instead.
  const [archiveOfferCount, setArchiveOfferCount] = useState<number | null>(
    null
  );
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  // Bumped when a save fails, so the editors remount showing the row
  // as it stands instead of the text that never landed.
  const [saveRevision, setSaveRevision] = useState(0);
  // The item sections' loaded counts, reported up by the content
  // (#748) so emptiness is worked out once, here, for the header
  // and the content alike.
  const [sectionCounts, setSectionCounts] = useState<
    Partial<Record<SectionKey, number>>
  >({});
  const handleSectionCounts = useCallback(
    (counts: Partial<Record<SectionKey, number>>) => {
      setSectionCounts(counts);
    },
    []
  );
  // The newest save started: only its answer may replace the page's
  // row, so an earlier save answering late cannot undo a later one.
  const latestSave = useRef(0);

  useEffect(() => {
    let cancelled = false;
    if (!playsetId) {
      setPageState({ status: "missing" });
      return;
    }
    getPlaysetRow({ playsetId })
      .then((row) => {
        if (cancelled) {
          return;
        }
        if (!row) {
          setPageState({ status: "missing" });
          return;
        }
        setPageState({ status: "ready", playset: row });
      })
      .catch((e) => {
        logError("PlaysetPage", e);
        if (!cancelled) {
          setPageState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId]);

  const handleUpdate = useCallback(
    (fields: {
      name?: string;
      description?: string;
      introduction?: string;
      contentFilter?: PlaysetContentFilter;
      suggestedRulesetId?: string | null;
      shared?: boolean;
    }): Promise<void> => {
      if (!playsetId) {
        return Promise.resolve();
      }
      const save = ++latestSave.current;
      return updatePlayset({ playsetId, ...fields })
        .then((row) => {
          if (save === latestSave.current) {
            setPageState({ status: "ready", playset: row });
          }
        })
        .catch((e) => {
          // updatePlayset already showed the generic failure message;
          // reset the editors to the row as it stands. A save that has
          // been overtaken by a newer one resets nothing. The share
          // switch (#829) instead turns itself back and shows the
          // message, so its failure rethrows to it without a remount;
          // every other field keeps the reset-and-swallow behaviour.
          if (save === latestSave.current && fields.shared === undefined) {
            setSaveRevision((revision) => revision + 1);
          }
          if (fields.shared !== undefined) {
            throw e;
          }
        });
    },
    [playsetId]
  );

  // Archive (#833) sets the archived time, Unarchive clears it: both
  // go through updatePlayset, and the returned row replaces the
  // page's, so the chip and Start campaign follow at once. A failure
  // has already shown its generic message; the row as it stands stays.
  const handleSetArchived = useCallback(
    (archivedAt: string | null) => {
      if (!playsetId) {
        return;
      }
      const save = ++latestSave.current;
      setArchiveBusy(true);
      return updatePlayset({ playsetId, archivedAt })
        .then((row) => {
          if (save === latestSave.current) {
            setPageState({ status: "ready", playset: row });
            setArchiveOfferCount(null);
          }
        })
        .catch(() => {
          // updatePlayset already showed the generic failure.
        })
        .finally(() => {
          setArchiveBusy(false);
        });
    },
    [playsetId]
  );

  const handleDelete = useCallback(() => {
    if (!playsetId || pageState.status !== "ready") {
      return;
    }
    const playset = pageState.playset;
    // The count comes first (#833): while campaigns use this
    // adventure, Delete offers Archive in the explanation dialog and
    // no file or row is touched (deletePlayset counts again before
    // removing anything, in case one started in between).
    setDeleting(true);
    countPlaysetCampaignWorlds({ playsetId })
      .then((campaignCount) => {
        if (campaignCount > 0) {
          setArchiveOfferCount(campaignCount);
          return undefined;
        }
        return confirm({
          title: `Delete ${playset.name}`,
          description:
            "Are you sure you want to delete this adventure? This cannot be undone.",
          confirmationText: "Delete",
          confirmationButtonProps: {
            variant: "contained",
            color: "error",
          },
        })
          .then(() => deletePlayset({ playsetId }))
          .then((result) => {
            if (result?.outcome === "in-use") {
              setArchiveOfferCount(result.campaignCount);
              return;
            }
            navigate(basePaths[BASE_ROUTES.PLAYSETS]);
          });
      })
      .catch(() => {
        // Cancelled, or the calls already showed the failure.
      })
      .finally(() => {
        setDeleting(false);
      });
  }, [playsetId, pageState, confirm, navigate]);

  if (pageState.status === "loading") {
    return <PageLoadingBar />;
  }

  if (pageState.status === "missing" || pageState.status === "failed") {
    return (
      <>
        <Head
          title={
            pageState.status === "missing"
              ? "Adventure not found"
              : "Adventure could not be loaded"
          }
        />
        <PageContent isPaper>
          <EmptyState
            isPageTitle
            showImage
            title={
              pageState.status === "missing"
                ? "Adventure not found"
                : "Adventure could not be loaded"
            }
            message={
              pageState.status === "missing"
                ? "No adventure stands at this address."
                : "The adventure could not be read."
            }
            callToAction={
              <Button
                component={Link}
                to={basePaths[BASE_ROUTES.PLAYSETS]}
                variant={"contained"}
                size={"large"}
              >
                Adventures
              </Button>
            }
          />
          {pageState.status === "failed" && (
            <Alert severity={"error"} sx={{ mt: 2 }}>
              Error loading adventure.
            </Alert>
          )}
        </PageContent>
      </>
    );
  }

  const playset = pageState.playset;
  const isCreator = playset.creator !== null && playset.creator === uid;
  // Empty (#748): the creator's adventure, with no introduction and
  // no items in any section (the Story count is its chapters and
  // scenes, #838).
  // Known only once every item section has reported its count, so
  // the panel and Start campaign's disabled state never flash on
  // counts that have not landed yet. No data change: the counts
  // and the introduction are what the page already reads.
  const itemSectionKeys: SectionKey[] = [
    "story",
    "npcs",
    "locations",
    "lore",
    "tables",
  ];
  const itemCountsKnown = itemSectionKeys.every(
    (key) => typeof sectionCounts[key] === "number"
  );
  const hasAnyItem = itemSectionKeys.some(
    (key) => (sectionCounts[key] ?? 0) > 0
  );
  const isEmptyAdventure =
    isCreator &&
    !playset.introduction?.trim() &&
    itemCountsKnown &&
    !hasAnyItem;

  return (
    <>
      <Head
        title={playset.name}
        description={`Adventure page for ${playset.name}`}
      />
      <PlaysetHeader
        // Remount on a save (or a failed one) so the header shows
        // the row as it stands.
        key={`header-${playset.id}-${playset.updated_at}-${saveRevision}`}
        playset={playset}
        isCreator={isCreator}
        deleting={deleting}
        onDelete={handleDelete}
        onSaveDetails={(fields) => handleUpdate(fields)}
        canStartCampaign={Boolean(uid)}
        isEmptyAdventure={isEmptyAdventure}
        onExport={uid ? () => setExportDialogOpen(true) : undefined}
        onArchive={() => void handleSetArchived(new Date().toISOString())}
        onUnarchive={() => void handleSetArchived(null)}
        archiveBusy={archiveBusy}
        archiveOfferCount={archiveOfferCount}
        onArchiveOfferConfirm={() =>
          void handleSetArchived(new Date().toISOString())
        }
        onArchiveOfferCancel={() => setArchiveOfferCount(null)}
      />
      {isCreator && (
        <Container maxWidth={"xl"}>
          <Alert
            severity={"info"}
            icon={<LockIcon fontSize={"small"} />}
            sx={{ mb: 2 }}
          >
            {
              "Everything except the introduction starts hidden from your players until you reveal it in a campaign."
            }
          </Alert>
        </Container>
      )}
      <ExportDialog
        open={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
        title={`Export ${playset.name}`}
        filenameStem={`adventure-${playset.name || playset.id}`.replace(/\s+/g, "-").toLowerCase()}
        appVersion={APP_VERSION}
        source={{ type: "playset", id: playset.id }}
        options={[{ key: "playset", label: "Adventure" }]}
        buildExporters={(keys): Exporter[] =>
          keys.has("playset") && uid
            ? [new PlaysetExporter({ playsetId: playset.id, userId: uid })]
            : []
        }
        autoStart
      />
      <PageContent isPaper setup>
        <PlaysetContent
          // Remount on a save so the editors show the row as it stands.
          key={`${playset.id}-${playset.updated_at}-${saveRevision}`}
          playset={playset}
          isCreator={isCreator}
          isEmptyAdventure={isEmptyAdventure}
          onSectionCountsChange={handleSectionCounts}
          onUpdate={handleUpdate}
        />
      </PageContent>
    </>
  );
}
