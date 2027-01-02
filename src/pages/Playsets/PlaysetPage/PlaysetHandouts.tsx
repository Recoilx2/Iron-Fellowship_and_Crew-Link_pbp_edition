import {
  Box,
  Button,
  Chip,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EditIcon from "@mui/icons-material/Edit";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConfirm } from "material-ui-confirm";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import {
  deletePlaysetHandout,
  listPlaysetHandouts,
  type PlaysetHandoutView,
} from "api-calls/playsets/adventureHandoutCalls";
import { logError } from "functions/errorReference";
import { HandoutForm, type HandoutFormHandout } from "./HandoutForm";
import { createAdventureHandoutAdapter } from "./adventureHandoutAdapter";
import {
  PlaysetSectionTitleRow,
  SharedWithPlayersChip,
} from "./PlaysetItemSection";
import { useHandoutPictureUrl } from "./useHandoutPictureUrl";

/**
 * The start of a handout's text (#841): its first two blocks, cut at a
 * word near 240 characters, so a card shows the opening without
 * carrying the whole text while its Markdown -- a heading, a list,
 * emphasis -- still renders as written. The card renders it through
 * the Markdown renderer, as every rendered Markdown in the app is, so
 * raw HTML never renders.
 */
function handoutTextStart(markdown: string): string {
  const blocks = markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block !== "")
    .slice(0, 2);
  const preview = blocks.join("\n\n");
  if (preview.length <= 240) {
    return preview;
  }
  const cut = preview.slice(0, 240);
  return `${cut.replace(/\s+\S*$/, "")}…`;
}

/**
 * One handout as a card (#841): its picture's preview once it has
 * one, its title, the start of its text as rendered Markdown, what it
 * holds (text, a picture or both), whether players see it yet, and
 * the creator's Edit and Delete. Cards sit two to a row on desktop and
 * one to a row on a phone.
 */
function HandoutCard(props: {
  view: PlaysetHandoutView;
  deleting: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { view, deleting } = props;
  const handout = view.handout;
  const pictureUrl = useHandoutPictureUrl(view.picturePreviewPath);
  const title = handout.title.trim();
  const name = title || "Untitled handout";
  const hasText = handout.text.trim() !== "";
  const hasPicture = handout.picture_id !== null;
  const holds = hasText && hasPicture
    ? "Text and picture"
    : hasText
      ? "Text"
      : "Picture";

  return (
    <Box
      component={"section"}
      aria-label={`Handout ${name}`}
      sx={{
        display: "flex",
        flexDirection: "column",
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        bgcolor: "background.paper",
        overflow: "hidden",
        minWidth: 0,
      }}
    >
      {pictureUrl && (
        <Box
          component={"img"}
          src={pictureUrl}
          alt={`${name} picture`}
          sx={{
            display: "block",
            width: "100%",
            aspectRatio: "3 / 2",
            objectFit: "cover",
            bgcolor: "action.hover",
          }}
        />
      )}
      <Box sx={{ p: 2, minWidth: 0, flexGrow: 1 }}>
        <Stack direction={"row"} spacing={1} alignItems={"flex-start"}>
          <Typography
            variant={"subtitle1"}
            component={"h3"}
            sx={{ flexGrow: 1, minWidth: 0, overflowWrap: "anywhere" }}
          >
            {name}
          </Typography>
          <IconButton
            aria-label={`Edit ${name}`}
            onClick={props.onEdit}
            sx={{ flexShrink: 0 }}
          >
            <EditIcon />
          </IconButton>
        </Stack>
        {hasText && (
          <Box
            sx={{
              mt: 1,
              fontFamily: "Georgia, 'Times New Roman', serif",
              fontStyle: "italic",
              overflowWrap: "anywhere",
            }}
          >
            <MarkdownRenderer markdown={handoutTextStart(handout.text)} />
          </Box>
        )}
        <Stack
          direction={"row"}
          spacing={1}
          alignItems={"center"}
          flexWrap={"wrap"}
          sx={{ mt: 2 }}
        >
          <Chip size={"small"} variant={"outlined"} label={holds} />
          <SharedWithPlayersChip
            shared={handout.shared_with_players}
            sharedLabel={"Revealed when a campaign starts"}
            unsharedLabel={"Hidden until revealed"}
          />
        </Stack>
      </Box>
      <Box sx={{ px: 2, pb: 1, display: "flex", justifyContent: "flex-end" }}>
        <Button
          size={"small"}
          color={"error"}
          aria-label={`Delete handout ${name}`}
          disabled={deleting}
          onClick={props.onDelete}
        >
          Delete handout
        </Button>
      </Box>
    </Box>
  );
}

type HandoutsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; views: PlaysetHandoutView[] };

/**
 * The adventure page's Handouts section (#841): every handout of the
 * adventure as a paper-look card, with the count shown in the section
 * list and the phone hub, Add handout at the top right of the panel,
 * and Edit opening the one handout form on the card's handout. Saving
 * goes through the adventure handout adapter, under the id the form
 * opened with; a landed save reloads the section, so the card shows
 * what was written. Deleting asks first.
 */
export function PlaysetHandouts(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  const { playsetId, onCountChange } = props;
  const confirm = useConfirm();
  const [state, setState] = useState<HandoutsState>({ status: "loading" });
  const [editing, setEditing] = useState<
    { handout: HandoutFormHandout; isNew: boolean } | null
  >(null);
  const [deletingId, setDeletingId] = useState<string | undefined>(undefined);
  // Bumped on a landed save or delete so the section reloads its list.
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listPlaysetHandouts({ playsetId })
      .then((views) => {
        if (!cancelled) {
          setState({ status: "ready", views });
        }
      })
      .catch((e) => {
        logError("PlaysetHandouts", e);
        if (!cancelled) {
          setState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId, refreshKey]);

  useEffect(() => {
    if (state.status === "ready") {
      onCountChange?.(state.views.length);
    }
  }, [state, onCountChange]);

  const adapter = useMemo(
    () => createAdventureHandoutAdapter(playsetId),
    [playsetId]
  );

  const openAdd = useCallback(() => {
    setEditing({
      handout: {
        id: crypto.randomUUID(),
        title: "",
        text: "",
        pictureId: null,
        hidden: true,
      },
      isNew: true,
    });
  }, []);

  const openEdit = useCallback((view: PlaysetHandoutView) => {
    setEditing({
      handout: {
        id: view.handout.id,
        title: view.handout.title,
        text: view.handout.text,
        pictureId: view.handout.picture_id,
        hidden: !view.handout.shared_with_players,
      },
      isNew: false,
    });
  }, []);

  const handleDelete = useCallback(
    (view: PlaysetHandoutView) => {
      const name = view.handout.title.trim() || "this handout";
      confirm({
        title: `Delete ${name}`,
        description:
          "Are you sure you want to delete this handout? This cannot be undone.",
        confirmationText: "Delete",
        confirmationButtonProps: {
          variant: "contained",
          color: "error",
        },
      })
        .then(async () => {
          setDeletingId(view.handout.id);
          await deletePlaysetHandout({
            playsetId,
            handoutId: view.handout.id,
          });
          setState((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  views: current.views.filter(
                    (candidate) => candidate.handout.id !== view.handout.id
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
    [confirm, playsetId]
  );

  return (
    <Box>
      <PlaysetSectionTitleRow
        title={"Handouts"}
        action={
          <Button
            variant={"outlined"}
            startIcon={<AddIcon />}
            onClick={openAdd}
            sx={{ minHeight: 44 }}
          >
            Add handout
          </Button>
        }
      />
      <Box sx={{ px: 2, py: 2 }}>
        {state.status === "loading" && (
          <Typography variant={"body2"} color={"text.secondary"}>
            Loading handouts…
          </Typography>
        )}
        {state.status === "failed" && (
          <Typography variant={"body2"} color={"error"}>
            Handouts could not be loaded.
          </Typography>
        )}
        {state.status === "ready" && state.views.length === 0 && (
          <Typography variant={"body2"} color={"text.secondary"}>
            No handouts yet.
          </Typography>
        )}
        {state.status === "ready" && state.views.length > 0 && (
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
              gap: 2,
              alignItems: "stretch",
            }}
          >
            {state.views.map((view) => (
              <HandoutCard
                key={view.handout.id}
                view={view}
                deleting={deletingId === view.handout.id}
                onEdit={() => openEdit(view)}
                onDelete={() => handleDelete(view)}
              />
            ))}
          </Box>
        )}
      </Box>
      {editing && (
        <HandoutForm
          handout={editing.handout}
          adapter={adapter}
          title={
            editing.isNew
              ? "Add handout"
              : `Edit ${editing.handout.title.trim() || "handout"}`
          }
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setRefreshKey((key) => key + 1);
          }}
        />
      )}
    </Box>
  );
}
