import { Box, Button, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "material-ui-confirm";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import type { PlaysetNPCView } from "api-calls/playsets/_getRef";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import { logError } from "functions/errorReference";
import { useResolvedPlaysetImageUrl } from "./useResolvedPlaysetImageUrl";

type NPCsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; views: PlaysetNPCView[] };

/** A note's saved Yjs bytes as Markdown (the helper logs undecodable bytes itself). */
function noteMarkdown(content: Uint8Array | null): string {
  return yjsUpdateToMarkdown(content ?? undefined);
}

function NPCNotes(props: { view: PlaysetNPCView }) {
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

function NPCGMDetails(props: { view: PlaysetNPCView }) {
  const { gmDetails } = props.view;
  if (!gmDetails) {
    return null;
  }
  const lines = [
    ...(gmDetails.goal ? [`Goal: ${gmDetails.goal}`] : []),
    ...(gmDetails.role ? [`Role: ${gmDetails.role}`] : []),
    ...(gmDetails.descriptor ? [`Descriptor: ${gmDetails.descriptor}`] : []),
    ...(gmDetails.disposition
      ? [`Disposition: ${gmDetails.disposition}`]
      : []),
    ...(gmDetails.activity ? [`Activity: ${gmDetails.activity}`] : []),
    ...(gmDetails.first_look ? [`First look: ${gmDetails.first_look}`] : []),
    ...(gmDetails.revealed_aspect
      ? [`Revealed aspect: ${gmDetails.revealed_aspect}`]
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

function NPCImage(props: {
  playsetId: string;
  npcId: string;
  filename: string;
  name: string;
}) {
  const url = useResolvedPlaysetImageUrl(
    props.playsetId,
    props.npcId,
    props.filename
  );
  if (!url) {
    return null;
  }
  return (
    <Box
      component={"img"}
      src={url}
      alt={`${props.name} image ${props.filename}`}
      sx={{ maxWidth: 320, maxHeight: 240, objectFit: "contain" }}
    />
  );
}

/**
 * An NPC's stored images (#485) in the creator's NPCs section: each
 * filename on the NPC row resolves through the playset images API and
 * shows beside the NPC.
 */
function NPCImages(props: {
  playsetId: string;
  npcId: string;
  filenames: string[];
  name: string;
}) {
  if (props.filenames.length === 0) {
    return null;
  }
  return (
    <Stack direction={"row"} spacing={1} flexWrap={"wrap"} sx={{ mt: 1 }}>
      {props.filenames.map((filename) => (
        <NPCImage
          key={filename}
          playsetId={props.playsetId}
          npcId={props.npcId}
          filename={filename}
          name={props.name}
        />
      ))}
    </Stack>
  );
}

/**
 * The playset page's NPCs section (#364): every NPC of the playset
 * with its name, its voice, its GM details and its public and GM-only
 * notes as Markdown, shown to the playset's creator only (the content
 * area only renders this for them). The creator deletes an NPC here;
 * its GM details, notes and stored images go with it. Content arrives
 * through the builder or import (later tickets) -- there is no editing
 * by hand.
 */
export function PlaysetNPCs(props: { playsetId: string }) {
  const { playsetId } = props;
  const confirm = useConfirm();
  const [state, setState] = useState<NPCsState>({ status: "loading" });
  const [deletingId, setDeletingId] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    listPlaysetNPCs({ playsetId })
      .then((views) => {
        if (!cancelled) {
          setState({ status: "ready", views });
        }
      })
      .catch((e) => {
        logError("PlaysetNPCs", e);
        if (!cancelled) {
          setState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId]);

  const handleDelete = useCallback(
    (view: PlaysetNPCView) => {
      const name = view.npc.name || "this NPC";
      confirm({
        title: `Delete ${name}`,
        description:
          "Are you sure you want to delete this NPC? Its GM details, notes and images will be deleted too. This cannot be undone.",
        confirmationText: "Delete",
        confirmationButtonProps: {
          variant: "contained",
          color: "error",
        },
      })
        .then(async () => {
          setDeletingId(view.npc.id);
          await deletePlaysetNPC({ npcId: view.npc.id });
          setState((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  views: current.views.filter(
                    (candidate) => candidate.npc.id !== view.npc.id
                  ),
                }
              : current
          );
        })
        .catch(() => {
          // Cancelled, or deletePlaysetNPC already showed the failure.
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
        NPCs
      </Typography>
      {state.status === "loading" && (
        <Typography variant={"body2"} color={"text.secondary"}>
          Loading NPCs…
        </Typography>
      )}
      {state.status === "failed" && (
        <Typography variant={"body2"} color={"error"}>
          NPCs could not be loaded.
        </Typography>
      )}
      {state.status === "ready" && state.views.length === 0 && (
        <Typography variant={"body2"} color={"text.secondary"}>
          No NPCs yet.
        </Typography>
      )}
      {state.status === "ready" && (
        <Stack spacing={2} sx={{ mt: 1 }}>
          {state.views.map((view) => (
            <Box key={view.npc.id}>
              <Stack
                direction={"row"}
                spacing={1}
                alignItems={"center"}
                flexWrap={"wrap"}
              >
                <Typography variant={"subtitle1"} component={"h3"}>
                  {view.npc.name}
                </Typography>
                <Typography variant={"body2"} color={"text.secondary"}>
                  {view.npc.shared_with_players
                    ? "Shared with players"
                    : "Not shared with players"}
                </Typography>
                <Button
                  size={"small"}
                  color={"error"}
                  aria-label={`Delete NPC ${view.npc.name}`}
                  disabled={deletingId === view.npc.id}
                  onClick={() => handleDelete(view)}
                >
                  Delete NPC
                </Button>
              </Stack>
              {view.npc.voice && (
                <Typography variant={"body2"} whiteSpace={"pre-wrap"}>
                  {`Voice: ${view.npc.voice}`}
                </Typography>
              )}
              <NPCImages
                playsetId={playsetId}
                npcId={view.npc.id}
                filenames={view.npc.image_filenames ?? []}
                name={view.npc.name}
              />
              <NPCGMDetails view={view} />
              <NPCNotes view={view} />
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
