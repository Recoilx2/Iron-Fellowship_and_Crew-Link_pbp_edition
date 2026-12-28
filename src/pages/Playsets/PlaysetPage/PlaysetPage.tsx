import { Alert, Button } from "@mui/material";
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
import type {
  PlaysetContentFilter,
  PlaysetTableRow,
} from "api-calls/playsets/_getRef";
import { basePaths, BASE_ROUTES } from "routes";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";
import { CreateCampaignDialog } from "pages/Campaign/CampaignSelectPage/components/CreateCampaignDialog";
import { ExportDialog } from "components/features/export/ExportDialog";
import { PlaysetExporter } from "services/export/exporters/exportPlayset";
import type { Exporter } from "services/export";
import { PlaysetHeader } from "./PlaysetHeader";
import { PlaysetContent } from "./PlaysetContent";

type PageState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "failed" }
  | { status: "ready"; playset: PlaysetTableRow };

/**
 * One playset's page (#362): its header (name and the creator's
 * actions) over its content area (description and introduction).
 * Every signed-in user reads the name, description and introduction
 * and may start a campaign from the playset (#391); only the creator
 * edits them or deletes the playset, which returns to the playsets list.
 */
export function PlaysetPage() {
  const { playsetId } = useParams();
  const uid = useStore((store) => store.auth.uid);
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [pageState, setPageState] = useState<PageState>({ status: "loading" });
  const [deleting, setDeleting] = useState(false);
  const [startCampaignOpen, setStartCampaignOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  // Bumped when a save fails, so the editors remount showing the row
  // as it stands instead of the text that never landed.
  const [saveRevision, setSaveRevision] = useState(0);
  // The newest save started: only its answer may replace the page's
  // row, so an earlier save answering late cannot undo a later one.
  const latestSave = useRef(0);
  // The playset the page currently stands on, so a save may also
  // check it still belongs here: one started on a playset the user
  // has since left must not write its row into the new playset
  // (#988), even when no newer save has started there yet.
  const currentPlaysetId = useRef(playsetId);

  useEffect(() => {
    currentPlaysetId.current = playsetId;
  }, [playsetId]);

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
    }) => {
      if (!playsetId) {
        return;
      }
      const save = ++latestSave.current;
      const savePlaysetId = playsetId;
      updatePlayset({ playsetId, ...fields })
        .then((row) => {
          if (
            save === latestSave.current &&
            currentPlaysetId.current === savePlaysetId &&
            row.id === savePlaysetId
          ) {
            setPageState({ status: "ready", playset: row });
          }
        })
        .catch(() => {
          // updatePlayset already showed the generic failure message;
          // reset the editors to the row as it stands. A save that has
          // been overtaken by a newer one, or belongs to a playset
          // the page has moved away from, resets nothing.
          if (
            save === latestSave.current &&
            currentPlaysetId.current === savePlaysetId
          ) {
            setSaveRevision((revision) => revision + 1);
          }
        });
    },
    [playsetId]
  );

  const handleDelete = useCallback(() => {
    if (!playsetId || pageState.status !== "ready") {
      return;
    }
    const playset = pageState.playset;
    confirm({
      title: `Delete ${playset.name}`,
      description:
        "Are you sure you want to delete this playset? This cannot be undone.",
      confirmationText: "Delete",
      confirmationButtonProps: {
        variant: "contained",
        color: "error",
      },
    })
      .then(() => {
        setDeleting(true);
        return deletePlayset({ playsetId });
      })
      .then(() => {
        navigate(basePaths[BASE_ROUTES.PLAYSETS]);
      })
      .catch(() => {
        // Cancelled, or deletePlayset already showed the failure.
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
              ? "Playset not found"
              : "Playset could not be loaded"
          }
        />
        <PageContent isPaper>
          <EmptyState
            isPageTitle
            showImage
            title={
              pageState.status === "missing"
                ? "Playset not found"
                : "Playset could not be loaded"
            }
            message={
              pageState.status === "missing"
                ? "No playset stands at this address."
                : "The playset could not be read."
            }
            callToAction={
              <Button
                component={Link}
                to={basePaths[BASE_ROUTES.PLAYSETS]}
                variant={"contained"}
                size={"large"}
              >
                Playsets
              </Button>
            }
          />
          {pageState.status === "failed" && (
            <Alert severity={"error"} sx={{ mt: 2 }}>
              Error loading playset.
            </Alert>
          )}
        </PageContent>
      </>
    );
  }

  const playset = pageState.playset;
  const isCreator = playset.creator !== null && playset.creator === uid;

  return (
    <>
      <Head
        title={playset.name}
        description={`Playset page for ${playset.name}`}
      />
      <PlaysetHeader
        // Remount on a save (or a failed one) so the name field shows
        // the row as it stands.
        key={`header-${playset.id}-${playset.updated_at}-${saveRevision}`}
        playset={playset}
        isCreator={isCreator}
        deleting={deleting}
        onDelete={handleDelete}
        onRename={(name) => handleUpdate({ name })}
        onStartCampaign={uid ? () => setStartCampaignOpen(true) : undefined}
        onExport={uid ? () => setExportDialogOpen(true) : undefined}
      />
      <ExportDialog
        open={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
        title={`Export ${playset.name}`}
        filenameStem={`playset-${playset.name || playset.id}`.replace(/\s+/g, "-").toLowerCase()}
        appVersion={APP_VERSION}
        source={{ type: "playset", id: playset.id }}
        options={[{ key: "playset", label: "Playset" }]}
        buildExporters={(keys): Exporter[] =>
          keys.has("playset") && uid
            ? [new PlaysetExporter({ playsetId: playset.id, userId: uid })]
            : []
        }
        autoStart
      />
      <CreateCampaignDialog
        open={startCampaignOpen}
        handleClose={() => setStartCampaignOpen(false)}
        playsetId={playset.id}
      />
      <PageContent isPaper>
        <PlaysetContent
          // Remount on a save so the editors show the row as it stands.
          key={`${playset.id}-${playset.updated_at}-${saveRevision}`}
          playset={playset}
          isCreator={isCreator}
          onUpdate={handleUpdate}
        />
      </PageContent>
    </>
  );
}
