import {
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import EditIcon from "@mui/icons-material/Edit";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useConfirm } from "material-ui-confirm";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import { logError } from "functions/errorReference";
import { useResolvedPlaysetImageUrl } from "./useResolvedPlaysetImageUrl";

/**
 * The pieces every playset item section shares (#363 locations,
 * #364 NPCs, #365 lore, #366 random tables, #367 plot steps): the
 * load/confirm-delete section shell (with optional move controls
 * for an ordered kind), GM detail lines, note rendering and stored
 * images. Each kind's section supplies its list/delete calls, its
 * labels and whatever only it shows (a location's map preview, an
 * NPC's voice, a plot step's done marker).
 */

type ItemSectionState<View> =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; views: View[] };

interface ItemNoteView {
  content: Uint8Array | null;
}

/**
 * Set by the adventure page's content while its empty-state panel
 * shows (#748): item sections then hide their header action (their
 * own Add button), so each Add name appears once on the page, in
 * the panel. Defaults to showing the action everywhere else.
 */
export const HidePlaysetItemHeaderActionsContext =
  createContext(false);


/** A note's saved Yjs bytes as Markdown (the helper logs undecodable bytes itself). */
function noteMarkdown(content: Uint8Array | null): string {
  return yjsUpdateToMarkdown(content);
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

/**
 * A section panel's 52 px title row (#760): every item section's
 * heading row, and the Story and Rules panels' row on the adventure
 * page. The heading carries the `playset-section-title` class so a
 * phone section view can hide it under its back bar.
 */
export function PlaysetSectionTitleRow(props: {
  title: string;
  /**
   * The header action slot (#743): a section's own action (the
   * NPCs section's Add person) at the row's right on desktop, full
   * width under the title on a phone.
   */
  action?: ReactNode;
}) {
  return (
    <Box
      sx={{
        minHeight: 52,
        display: "flex",
        flexDirection: { xs: "column", sm: "row" },
        alignItems: { xs: "stretch", sm: "center" },
        gap: 1,
        px: 2,
        py: props.action ? 1 : 0,
        borderBottom: 1,
        borderColor: "divider",
      }}
    >
      <Typography
        variant={"h6"}
        component={"h2"}
        className={"playset-section-title"}
        sx={props.action ? { flexGrow: 1 } : undefined}
      >
        {props.title}
      </Typography>
      {props.action && (
        <Box
          sx={{
            display: "flex",
            "& > *": { width: { xs: "100%", sm: "auto" } },
          }}
        >
          {props.action}
        </Box>
      )}
    </Box>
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
 * An item row's sharing status chip (#760); nothing for a kind with
 * no sharing flag. The chip's words come from the item's sharing
 * setting: shared items read "Players can see this", the rest
 * "Hidden from players" -- unless the kind passes its own labels
 * (random tables read "GM only" when not shared, #827).
 */
export function SharedWithPlayersChip(props: {
  shared: boolean | undefined;
  sharedLabel?: string;
  unsharedLabel?: string;
}) {
  if (props.shared === undefined) {
    return null;
  }
  return (
    <Chip
      size={"small"}
      variant={"outlined"}
      icon={props.shared ? <VisibilityIcon /> : <VisibilityOffIcon />}
      label={
        props.shared
          ? (props.sharedLabel ?? "Players can see this")
          : (props.unsharedLabel ?? "Hidden from players")
      }
      sx={{ maxWidth: "100%", flexShrink: 0 }}
    />
  );
}

/**
 * A playset item kind's section: its heading, loading/failed/empty
 * lines, and one row per item (name, shared flag where the kind has
 * one, `renderHeaderExtra`, move buttons where `moveItem` is given,
 * delete button) followed by whatever `renderDetails` adds for that
 * kind. The creator deletes an item here; its GM details, notes and
 * stored images go with it. An ordered kind's move swaps the item
 * with its neighbour, persists the whole new order through
 * `moveItem`, and only then shows it; every move button is disabled
 * while a move is in flight, so none reads stale order.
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
  /** The delete prompt's words, when the shared default would name
   * what the kind does not have (lore has notes and images but no GM
   * details). */
  deleteDescription?: string;
  listItems: (params: { playsetId: string }) => Promise<View[]>;
  deleteItem: (view: View) => Promise<void>;
  itemIdOf: (view: View) => string;
  itemNameOf: (view: View) => string;
  /**
   * The sharing status chip; return undefined for a creator-only
   * kind with no sharing flag (plot steps), which omits the chip. The
   * prop stays required so a kind with a flag cannot forget it silently.
   */
  sharedWithPlayersOf: (view: View) => boolean | undefined;
  /**
   * The sharing chip's own words for this kind (#827), in place of
   * the defaults "Players can see this" / "Hidden from players".
   */
  sharedChipLabel?: string;
  unsharedChipLabel?: string;
  /** Extra beside the name in the row header, e.g. a plot step's done marker. */
  renderHeaderExtra?: (view: View) => ReactNode;
  /**
   * The section's header action (#743), shown in the title row's
   * action slot (right on desktop, full width under the title on a
   * phone); kinds without hand-adding omit it.
   */
  headerAction?: ReactNode;
  /**
   * Opens hand-editing for one item (#743): given, each row ends
   * with an Edit button named for the item ("Edit <name>"), before
   * its Delete button.
   */
  onEditItem?: (view: View) => void;
  /**
   * Persists the whole new order after a move; returning the views
   * as they now stand (e.g. with positions renumbered) replaces them.
   * Given only by an ordered kind (plot steps); its presence shows
   * the move up/down buttons.
   */
  moveItem?: (orderedViews: View[]) => Promise<View[] | void>;
  renderDetails: (view: View, views: View[]) => ReactNode;
  /**
   * Reports the loaded item count (#760), so the adventure page's
   * section list and phone hub can show it beside the section name.
   * Called whenever the loaded views change (load, move, delete).
   */
  onCountChange?: (count: number) => void;
}) {
  const { playsetId, listItems, logTag, onCountChange } = props;
  const hideHeaderAction = useContext(
    HidePlaysetItemHeaderActionsContext
  );
  const confirm = useConfirm();
  const [state, setState] = useState<ItemSectionState<View>>({
    status: "loading",
  });
  const [deletingId, setDeletingId] = useState<string | undefined>(undefined);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listItems({ playsetId })
      .then((views) => {
        if (!cancelled) {
          setState({ status: "ready", views });
        }
      })
      .catch((e) => {
        logError(logTag, e);
        if (!cancelled) {
          setState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
    // listItems and logTag are each kind's module-level function and
    // constant, so naming them here never re-runs the effect.
  }, [playsetId, listItems, logTag]);

  useEffect(() => {
    if (state.status === "ready") {
      onCountChange?.(state.views.length);
    }
  }, [state, onCountChange]);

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

  const handleMove = useCallback(
    (view: View, views: View[], direction: "up" | "down") => {
      if (!props.moveItem || moving) {
        return;
      }
      const index = views.findIndex(
        (candidate) => props.itemIdOf(candidate) === props.itemIdOf(view)
      );
      const swapWith = direction === "up" ? index - 1 : index + 1;
      if (index < 0 || swapWith < 0 || swapWith >= views.length) {
        return;
      }
      const reordered = [...views];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(swapWith, 0, moved);
      setMoving(true);
      props
        .moveItem(reordered)
        .then((updated) => {
          setState({ status: "ready", views: updated ?? reordered });
        })
        .catch((e) => {
          logError(props.logTag, e);
        })
        .finally(() => {
          setMoving(false);
        });
    },
    [moving, props]
  );

  return (
    <Box>
      <PlaysetSectionTitleRow
        title={props.title}
        action={hideHeaderAction ? undefined : props.headerAction}
      />
      <Box sx={{ px: 2, py: 2 }}>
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
          <Stack>
            {state.views.map((view, index) => (
              <Box key={props.itemIdOf(view)}>
                {index > 0 && <Divider sx={{ my: 2 }} />}
                <Stack
                  direction={"row"}
                  spacing={1}
                  alignItems={props.moveItem ? "flex-start" : "center"}
                  flexWrap={"wrap"}
                >
                  <Stack
                    direction={"row"}
                    spacing={1}
                    alignItems={"center"}
                    flexWrap={"wrap"}
                    sx={{ flex: "1 1 180px", minWidth: 0 }}
                  >
                    <Typography
                      variant={"subtitle1"}
                      component={"h3"}
                      sx={{ minWidth: 0 }}
                    >
                      {props.itemNameOf(view)}
                    </Typography>
                    {props.renderHeaderExtra?.(view)}
                    <SharedWithPlayersChip
                      shared={props.sharedWithPlayersOf(view)}
                      sharedLabel={props.sharedChipLabel}
                      unsharedLabel={props.unsharedChipLabel}
                    />
                  </Stack>
                  {props.moveItem && (
                    <Box
                      sx={{
                        display: "flex",
                        flexDirection: "column",
                        flexShrink: 0,
                        width: 44,
                      }}
                    >
                      <IconButton
                        aria-label={`Move ${props.itemNameOf(view)} up`}
                        disabled={index === 0 || moving}
                        onClick={() => handleMove(view, state.views, "up")}
                      >
                        <ArrowUpwardIcon />
                      </IconButton>
                      <IconButton
                        aria-label={`Move ${props.itemNameOf(view)} down`}
                        disabled={index === state.views.length - 1 || moving}
                        onClick={() => handleMove(view, state.views, "down")}
                      >
                        <ArrowDownwardIcon />
                      </IconButton>
                    </Box>
                  )}
                  {props.onEditItem && (
                    <IconButton
                      aria-label={`Edit ${props.itemNameOf(view)}`}
                      onClick={() => props.onEditItem?.(view)}
                    >
                      <EditIcon />
                    </IconButton>
                  )}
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
    </Box>
  );
}
