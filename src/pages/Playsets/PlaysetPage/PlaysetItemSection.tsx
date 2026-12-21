import { Box, Button, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useConfirm } from "material-ui-confirm";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import { logError } from "functions/errorReference";
import { useResolvedPlaysetImageUrl } from "./useResolvedPlaysetImageUrl";

/**
 * The pieces every playset item section shares (#363 locations,
 * #364 NPCs, #365 lore, #366 random tables, later plot steps): the load/confirm-delete
 * section shell, GM detail lines, note rendering and stored images.
 * Each kind's section supplies its list/delete calls, its labels and
 * whatever only it shows (a location's map preview, an NPC's voice).
 */

type ItemSectionState<View> =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; views: View[] };

interface ItemNoteView {
  content: Uint8Array | null;
}

/** A note's saved Yjs bytes as Markdown (the helper logs undecodable bytes itself). */
function noteMarkdown(content: Uint8Array | null): string {
  return yjsUpdateToMarkdown(content ?? undefined);
}

/** One item's public and GM-only notes as Markdown, when they have content. */
export function PlaysetItemNotes(props: {
  publicNote: ItemNoteView | undefined;
  gmOnlyNote: ItemNoteView | undefined;
}) {
  const publicMarkdown = props.publicNote
    ? noteMarkdown(props.publicNote.content)
    : "";
  const gmMarkdown = props.gmOnlyNote
    ? noteMarkdown(props.gmOnlyNote.content)
    : "";
  return (
    <>
      {props.publicNote && publicMarkdown && (
        <Box>
          <Typography variant={"subtitle2"} component={"h4"}>
            Public note
          </Typography>
          <MarkdownRenderer markdown={publicMarkdown} />
        </Box>
      )}
      {props.gmOnlyNote && gmMarkdown && (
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

/** GM detail lines under one heading; nothing shows when there are none. */
export function PlaysetItemGMDetails(props: { lines: string[] }) {
  if (props.lines.length === 0) {
    return null;
  }
  return (
    <Box>
      <Typography variant={"subtitle2"} component={"h4"}>
        GM details
      </Typography>
      {props.lines.map((line) => (
        <Typography key={line} variant={"body2"} whiteSpace={"pre-wrap"}>
          {line}
        </Typography>
      ))}
    </Box>
  );
}

function PlaysetItemImage(props: {
  playsetId: string;
  itemId: string;
  filename: string;
  name: string;
}) {
  const url = useResolvedPlaysetImageUrl(
    props.playsetId,
    props.itemId,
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
 * One playset item's stored images (#485): each filename on the item
 * row resolves through the playset images API and shows beside it.
 */
export function PlaysetItemImages(props: {
  playsetId: string;
  itemId: string;
  filenames: string[];
  name: string;
}) {
  if (props.filenames.length === 0) {
    return null;
  }
  return (
    <Stack direction={"row"} spacing={1} flexWrap={"wrap"} sx={{ mt: 1 }}>
      {props.filenames.map((filename) => (
        <PlaysetItemImage
          key={filename}
          playsetId={props.playsetId}
          itemId={props.itemId}
          filename={filename}
          name={props.name}
        />
      ))}
    </Stack>
  );
}

/**
 * A playset item kind's section: its heading, loading/failed/empty
 * lines, and one row per item (name, shared flag, delete button)
 * followed by whatever `renderDetails` adds for that kind. The
 * creator deletes an item here; its GM details, notes and stored
 * images go with it.
 */
export function PlaysetItemSection<View>(props: {
  playsetId: string;
  title: string;
  loadingText: string;
  failedText: string;
  emptyText: string;
  /** e.g. "location" / "NPC" — names the item in the delete prompt and button. */
  noun: string;
  logTag: string;
  /** The delete prompt's words, when the kind has no GM details, notes or images to lose. */
  deleteDescription?: string;
  listItems: (params: { playsetId: string }) => Promise<View[]>;
  deleteItem: (view: View) => Promise<void>;
  itemIdOf: (view: View) => string;
  itemNameOf: (view: View) => string;
  sharedWithPlayersOf: (view: View) => boolean;
  renderDetails: (view: View, views: View[]) => ReactNode;
}) {
  const { playsetId } = props;
  const confirm = useConfirm();
  const [state, setState] = useState<ItemSectionState<View>>({
    status: "loading",
  });
  const [deletingId, setDeletingId] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    props
      .listItems({ playsetId })
      .then((views) => {
        if (!cancelled) {
          setState({ status: "ready", views });
        }
      })
      .catch((e) => {
        logError(props.logTag, e);
        if (!cancelled) {
          setState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
    // listItems/logTag are the kind's stable module functions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playsetId]);

  const handleDelete = useCallback(
    (view: View) => {
      const name = props.itemNameOf(view) || `this ${props.noun}`;
      confirm({
        title: `Delete ${name}`,
        description:
          props.deleteDescription ??
          `Are you sure you want to delete this ${props.noun}? Its GM details, notes and images will be deleted too. This cannot be undone.`,
        confirmationText: "Delete",
        confirmationButtonProps: {
          variant: "contained",
          color: "error",
        },
      })
        .then(async () => {
          setDeletingId(props.itemIdOf(view));
          await props.deleteItem(view);
          setState((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  views: current.views.filter(
                    (candidate) =>
                      props.itemIdOf(candidate) !== props.itemIdOf(view)
                  ),
                }
              : current
          );
        })
        .catch(() => {
          // Cancelled, or the delete call already showed the failure.
        })
        .finally(() => {
          setDeletingId(undefined);
        });
    },
    [confirm, props]
  );

  return (
    <Box>
      <Typography variant={"h6"} component={"h2"}>
        {props.title}
      </Typography>
      {state.status === "loading" && (
        <Typography variant={"body2"} color={"text.secondary"}>
          {props.loadingText}
        </Typography>
      )}
      {state.status === "failed" && (
        <Typography variant={"body2"} color={"error"}>
          {props.failedText}
        </Typography>
      )}
      {state.status === "ready" && state.views.length === 0 && (
        <Typography variant={"body2"} color={"text.secondary"}>
          {props.emptyText}
        </Typography>
      )}
      {state.status === "ready" && (
        <Stack spacing={2} sx={{ mt: 1 }}>
          {state.views.map((view) => (
            <Box key={props.itemIdOf(view)}>
              <Stack
                direction={"row"}
                spacing={1}
                alignItems={"center"}
                flexWrap={"wrap"}
              >
                <Typography variant={"subtitle1"} component={"h3"}>
                  {props.itemNameOf(view)}
                </Typography>
                <Typography variant={"body2"} color={"text.secondary"}>
                  {props.sharedWithPlayersOf(view)
                    ? "Shared with players"
                    : "Not shared with players"}
                </Typography>
                <Button
                  size={"small"}
                  color={"error"}
                  aria-label={`Delete ${props.noun} ${props.itemNameOf(view)}`}
                  disabled={deletingId === props.itemIdOf(view)}
                  onClick={() => handleDelete(view)}
                >
                  Delete {props.noun}
                </Button>
              </Stack>
              {props.renderDetails(view, state.views)}
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
