import {
  Box,
  Button,
  Divider,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditIcon from "@mui/icons-material/Edit";
import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "material-ui-confirm";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import {
  listPlaysetChapters,
  type PlaysetChapterView,
} from "api-calls/playsets/listPlaysetChapters";
import {
  deleteAdventureChapter,
  reorderAdventureChapters,
} from "api-calls/playsets/adventureChapters";
import {
  ChapterForm,
  type ChapterValues,
} from "components/features/chapters/ChapterForm";
import { logError } from "functions/errorReference";
import { adventureChapterAdapter } from "./adventureChapterAdapter";

type StoryState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; chapters: PlaysetChapterView[] };

/** The chapter the form is editing, with the story position it saves at. */
interface ChapterEditing {
  chapter: ChapterValues;
  sortOrder: number;
  /** True while the chapter is new: the form's title reads "Add chapter". */
  adding: boolean;
}

/** The next story position after every chapter an adventure holds. */
function nextSortOrder(chapters: PlaysetChapterView[]): number {
  return chapters.reduce(
    (next, view) => Math.max(next, view.chapter.sort_order + 1),
    0
  );
}

/**
 * The wording of the delete prompt (#884): what the chapter is called
 * and how many scenes go with it.
 */
function deletePrompt(view: PlaysetChapterView): string {
  const scenes = view.scenes.length;
  if (scenes === 0) {
    return `Delete the chapter "${view.chapter.title}"?`;
  }
  return `Delete the chapter "${view.chapter.title}" and its ${scenes} ${
    scenes === 1 ? "scene" : "scenes"
  }?`;
}

/**
 * The adventure page's Story section (#838, hand-editing #884): the
 * adventure as chapters of scenes, under the introduction. Each
 * chapter is a panel with its number, its title, its Markdown summary
 * and its scenes' titles in story order, so an adventure whose plot
 * steps were converted reads as its "Story" chapter with one scene
 * per step.
 *
 * The creator builds the story here: Add chapter, under the last
 * chapter, and Edit, the up and down arrows and Delete at the right
 * of each chapter's title row. Add and Edit open the one chapter
 * form, through the adventure save adapter this section supplies
 * (`adventureChapterAdapter`, which writes through the adventure
 * chapter calls under the id the form fixed when it opened). An
 * arrow swaps the chapter with its neighbour and writes the whole new
 * order before showing it; every arrow is disabled while a move is in
 * flight, so none reads stale order. Delete asks first, naming the
 * chapter and how many of its scenes go with it, and the database
 * takes those scenes with the chapter. Row level security is the
 * creator's, so anyone else reads no chapters and sees none of these
 * controls.
 *
 * The chapters come through the chapter and scene kind definitions
 * (#822). It reports the loaded count upward as the other sections do
 * (#748), chapters and scenes together, so an adventure holding
 * either is not empty.
 */
export function PlaysetStory(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  const { playsetId, onCountChange } = props;
  const [state, setState] = useState<StoryState>({ status: "loading" });
  // Bumped when a save or a delete lands, so the section reloads.
  const [refreshKey, setRefreshKey] = useState(0);
  const [editing, setEditing] = useState<ChapterEditing | null>(null);
  const [deletingId, setDeletingId] = useState<string | undefined>(undefined);
  const [moving, setMoving] = useState(false);
  const confirm = useConfirm();

  useEffect(() => {
    let cancelled = false;
    listPlaysetChapters({ playsetId })
      .then((chapters) => {
        if (!cancelled) {
          setState({ status: "ready", chapters });
        }
      })
      .catch((error) => {
        logError("PlaysetStory", error);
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
      onCountChange?.(
        state.chapters.reduce(
          (count, view) => count + 1 + view.scenes.length,
          0
        )
      );
    }
  }, [state, onCountChange]);

  const reload = useCallback(() => {
    setRefreshKey((key) => key + 1);
  }, []);

  const openAdd = useCallback(() => {
    setEditing({
      // No id: the form picks one when it opens, so a retried save
      // updates that chapter rather than adding a second.
      chapter: { title: "", summary: "" },
      sortOrder: nextSortOrder(state.status === "ready" ? state.chapters : []),
      adding: true,
    });
  }, [state]);

  const openEdit = useCallback((view: PlaysetChapterView) => {
    setEditing({
      chapter: {
        id: view.chapter.id,
        title: view.chapter.title,
        summary: view.chapter.summary,
      },
      sortOrder: view.chapter.sort_order,
      adding: false,
    });
  }, []);

  const handleMove = useCallback(
    (view: PlaysetChapterView, direction: "up" | "down") => {
      if (state.status !== "ready" || moving) {
        return;
      }
      const chapters = state.chapters;
      const index = chapters.findIndex(
        (candidate) => candidate.chapter.id === view.chapter.id
      );
      const swapWith = direction === "up" ? index - 1 : index + 1;
      if (index < 0 || swapWith < 0 || swapWith >= chapters.length) {
        return;
      }
      const reordered = [...chapters];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(swapWith, 0, moved);
      // The views after the write carry their new positions, so a
      // later edit of one saves at the place it now holds instead of
      // the place it held before the move.
      const renumbered = reordered.map((candidate, position) => ({
        ...candidate,
        chapter: { ...candidate.chapter, sort_order: position },
      }));
      setMoving(true);
      reorderAdventureChapters({
        playsetId,
        chapterIds: reordered.map((candidate) => candidate.chapter.id),
      })
        .then(() => {
          setState({ status: "ready", chapters: renumbered });
        })
        .catch((error) => {
          logError("PlaysetStory", error);
        })
        .finally(() => {
          setMoving(false);
        });
    },
    [moving, playsetId, state]
  );

  const handleDelete = useCallback(
    (view: PlaysetChapterView) => {
      confirm({
        title: deletePrompt(view),
        description: "This cannot be undone.",
        confirmationText: "Delete",
        confirmationButtonProps: {
          variant: "contained",
          color: "error",
        },
      })
        .then(async () => {
          setDeletingId(view.chapter.id);
          await deleteAdventureChapter({
            playsetId,
            chapterId: view.chapter.id,
          });
          reload();
        })
        .catch(() => {
          // Cancelled, or the delete call already showed the failure.
        })
        .finally(() => {
          setDeletingId(undefined);
        });
    },
    [confirm, playsetId, reload]
  );

  const chapters = state.status === "ready" ? state.chapters : [];

  return (
    <Box sx={{ px: 2, py: 2, minWidth: 0 }}>
      {state.status === "loading" && (
        <Typography variant="body2" color="text.secondary">
          Loading the story…
        </Typography>
      )}
      {state.status === "failed" && (
        <Typography variant="body2" color="error">
          The story could not be loaded.
        </Typography>
      )}
      {state.status === "ready" && chapters.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No chapters yet.
        </Typography>
      )}
      {state.status === "ready" && (
        <Stack spacing={2}>
          {chapters.map((view, index) => (
            <Box
              key={view.chapter.id}
              component={"section"}
              aria-label={`Chapter ${index + 1}: ${view.chapter.title}`}
              sx={{
                border: 1,
                borderColor: "divider",
                borderRadius: 1,
                p: 2,
                minWidth: 0,
                bgcolor: "background.paper",
              }}
            >
              <Stack
                direction={"row"}
                spacing={1}
                alignItems={"flex-start"}
                flexWrap={"wrap"}
              >
                <Box sx={{ flex: "1 1 180px", minWidth: 0 }}>
                  <Typography
                    variant="overline"
                    component={"p"}
                    color="text.secondary"
                    sx={{ display: "block", overflowWrap: "anywhere" }}
                  >
                    {`Chapter ${index + 1}`}
                  </Typography>
                  <Typography
                    variant="h6"
                    component={"h3"}
                    sx={{ overflowWrap: "anywhere" }}
                  >
                    {view.chapter.title}
                  </Typography>
                </Box>
                <Box sx={{ display: "flex", alignItems: "center" }}>
                  <IconButton
                    aria-label={`Move ${view.chapter.title} up`}
                    disabled={index === 0 || moving}
                    onClick={() => handleMove(view, "up")}
                    sx={{ minHeight: 44, minWidth: 44 }}
                  >
                    <ArrowUpwardIcon />
                  </IconButton>
                  <IconButton
                    aria-label={`Move ${view.chapter.title} down`}
                    disabled={index === chapters.length - 1 || moving}
                    onClick={() => handleMove(view, "down")}
                    sx={{ minHeight: 44, minWidth: 44 }}
                  >
                    <ArrowDownwardIcon />
                  </IconButton>
                  <IconButton
                    aria-label={`Edit ${view.chapter.title}`}
                    onClick={() => openEdit(view)}
                    sx={{ minHeight: 44, minWidth: 44 }}
                  >
                    <EditIcon />
                  </IconButton>
                  <IconButton
                    aria-label={`Delete chapter ${view.chapter.title}`}
                    disabled={deletingId === view.chapter.id}
                    onClick={() => handleDelete(view)}
                    sx={{ minHeight: 44, minWidth: 44 }}
                  >
                    <DeleteOutlineIcon />
                  </IconButton>
                </Box>
              </Stack>
              {view.chapter.summary.trim() !== "" && (
                <Box sx={{ mt: 1, overflowWrap: "anywhere" }}>
                  <MarkdownRenderer markdown={view.chapter.summary} />
                </Box>
              )}
              {view.scenes.length > 0 && (
                <Stack spacing={1} sx={{ mt: 2 }}>
                  {view.scenes.map((scene, sceneIndex) => (
                    <Box key={scene.id}>
                      {sceneIndex > 0 && <Divider sx={{ mb: 1 }} />}
                      <Typography
                        variant="subtitle1"
                        component={"h4"}
                        sx={{ overflowWrap: "anywhere" }}
                      >
                        {scene.title}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>
          ))}
          <Box>
            <Button
              variant={"outlined"}
              startIcon={<AddIcon />}
              onClick={openAdd}
              sx={{ minHeight: 44 }}
            >
              Add chapter
            </Button>
          </Box>
        </Stack>
      )}
      {editing && (
        <ChapterForm
          key={editing.chapter.id ?? "new"}
          title={
            editing.adding ? "Add chapter" : `Edit ${editing.chapter.title}`
          }
          chapter={editing.chapter}
          save={
            adventureChapterAdapter({
              playsetId,
              sortOrder: editing.sortOrder,
            }).save
          }
          onSaved={() => {
            setEditing(null);
            reload();
          }}
          onCancel={() => setEditing(null)}
        />
      )}
    </Box>
  );
}
