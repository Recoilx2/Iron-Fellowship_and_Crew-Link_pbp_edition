import { Box, Button, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "material-ui-confirm";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { listPlaysetLocations } from "api-calls/playsets/listPlaysetLocations";
import { deletePlaysetLocation } from "api-calls/playsets/deletePlaysetLocation";
import type { PlaysetLocationView } from "api-calls/playsets/_getRef";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import { logError } from "functions/errorReference";
import {
  PlaysetLocationImages,
  PlaysetLocationMapPreview,
} from "./PlaysetLocationMapPreview";

type LocationsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; views: PlaysetLocationView[] };

/** A note's saved Yjs bytes as Markdown (the helper logs undecodable bytes itself). */
function noteMarkdown(content: Uint8Array | null): string {
  return yjsUpdateToMarkdown(content ?? undefined);
}

function LocationNotes(props: { view: PlaysetLocationView }) {
  const { view } = props;
  const publicMarkdown = view.publicNote
    ? noteMarkdown(view.publicNote.content)
    : "";
  const gmMarkdown = view.gmOnlyNote
    ? noteMarkdown(view.gmOnlyNote.content)
    : "";
  return (
    <>
      {view.publicNote && publicMarkdown && (
        <Box>
          <Typography variant={"subtitle2"} component={"h4"}>
            Public note
          </Typography>
          <MarkdownRenderer markdown={publicMarkdown} />
        </Box>
      )}
      {view.gmOnlyNote && gmMarkdown && (
        <Box>
          <Typography variant={"subtitle2"} component={"h4"}>
            GM-only note
          </Typography>
          <MarkdownRenderer markdown={gmMarkdown} />
        </Box>
      )}
    </>
  );
}

function LocationGMDetails(props: { view: PlaysetLocationView }) {
  const { gmDetails } = props.view;
  if (!gmDetails) {
    return null;
  }
  const fieldLines = gmDetails.fields
    ? Object.entries(gmDetails.fields)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}: ${value}`)
    : [];
  const lines = [
    ...fieldLines,
    ...(gmDetails.descriptor ? [`Descriptor: ${gmDetails.descriptor}`] : []),
    ...(gmDetails.trouble ? [`Trouble: ${gmDetails.trouble}`] : []),
    ...(gmDetails.location_features
      ? [`Location features: ${gmDetails.location_features}`]
      : []),
  ];
  if (lines.length === 0) {
    return null;
  }
  return (
    <Box>
      <Typography variant={"subtitle2"} component={"h4"}>
        GM details
      </Typography>
      {lines.map((line) => (
        <Typography key={line} variant={"body2"} whiteSpace={"pre-wrap"}>
          {line}
        </Typography>
      ))}
    </Box>
  );
}

/**
 * The playset page's Locations section (#363): every location of the
 * playset with its name, shared flag, GM details and its public and
 * GM-only notes as Markdown, shown to the playset's creator only (the
 * content area only renders this for them). The creator deletes a
 * location here; its GM details, notes and stored images go with it.
 * Content arrives through the builder or import (later tickets) --
 * there is no editing by hand. Each location's images and a read-only
 * preview of its hex map on its map background image show here (#485).
 */
export function PlaysetLocations(props: { playsetId: string }) {
  const { playsetId } = props;
  const confirm = useConfirm();
  const [state, setState] = useState<LocationsState>({ status: "loading" });
  const [deletingId, setDeletingId] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    listPlaysetLocations({ playsetId })
      .then((views) => {
        if (!cancelled) {
          setState({ status: "ready", views });
        }
      })
      .catch((e) => {
        logError("PlaysetLocations", e);
        if (!cancelled) {
          setState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId]);

  const handleDelete = useCallback(
    (view: PlaysetLocationView) => {
      const name = view.location.name || "this location";
      confirm({
        title: `Delete ${name}`,
        description:
          "Are you sure you want to delete this location? Its GM details, notes and images will be deleted too. This cannot be undone.",
        confirmationText: "Delete",
        confirmationButtonProps: {
          variant: "contained",
          color: "error",
        },
      })
        .then(async () => {
          setDeletingId(view.location.id);
          await deletePlaysetLocation({ locationId: view.location.id });
          setState((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  views: current.views.filter(
                    (candidate) => candidate.location.id !== view.location.id
                  ),
                }
              : current
          );
        })
        .catch(() => {
          // Cancelled, or deletePlaysetLocation already showed the failure.
        })
        .finally(() => {
          setDeletingId(undefined);
        });
    },
    [confirm]
  );

  return (
    <Box>
      <Typography variant={"h6"} component={"h2"}>
        Locations
      </Typography>
      {state.status === "loading" && (
        <Typography variant={"body2"} color={"text.secondary"}>
          Loading locations…
        </Typography>
      )}
      {state.status === "failed" && (
        <Typography variant={"body2"} color={"error"}>
          Locations could not be loaded.
        </Typography>
      )}
      {state.status === "ready" && state.views.length === 0 && (
        <Typography variant={"body2"} color={"text.secondary"}>
          No locations yet.
        </Typography>
      )}
      {state.status === "ready" && (
        <Stack spacing={2} sx={{ mt: 1 }}>
          {state.views.map((view) => (
            <Box key={view.location.id}>
              <Stack
                direction={"row"}
                spacing={1}
                alignItems={"center"}
                flexWrap={"wrap"}
              >
                <Typography variant={"subtitle1"} component={"h3"}>
                  {view.location.name}
                </Typography>
                <Typography variant={"body2"} color={"text.secondary"}>
                  {view.location.shared_with_players
                    ? "Shared with players"
                    : "Not shared with players"}
                </Typography>
                <Button
                  size={"small"}
                  color={"error"}
                  aria-label={`Delete location ${view.location.name}`}
                  disabled={deletingId === view.location.id}
                  onClick={() => handleDelete(view)}
                >
                  Delete location
                </Button>
              </Stack>
              <PlaysetLocationImages
                playsetId={playsetId}
                locationId={view.location.id}
                filenames={view.location.image_filenames ?? []}
                name={view.location.name}
              />
              <PlaysetLocationMapPreview
                playsetId={playsetId}
                view={view}
                views={state.views}
              />
              <LocationGMDetails view={view} />
              <LocationNotes view={view} />
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
