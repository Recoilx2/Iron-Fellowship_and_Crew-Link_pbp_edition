import { Box, Divider, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import {
  listPlaysetChapters,
  type PlaysetChapterView,
} from "api-calls/playsets/listPlaysetChapters";
import { logError } from "functions/errorReference";

type StoryState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; chapters: PlaysetChapterView[] };

/**
 * The adventure page's Story section (#838): the adventure as
 * chapters of scenes, under the introduction. Each chapter is a panel
 * with its number, its title, its Markdown summary and its scenes'
 * titles in story order, so an adventure whose plot steps were
 * converted reads as its "Story" chapter with one scene per step.
 * Read-only here: editing chapters and scenes, and reading a scene's
 * passage, come in their own tickets. The chapters come through the
 * chapter and scene kind definitions (#822) and row-level security is
 * the creator's, so anyone else reads no chapters. It reports the
 * loaded count upward as the other sections do (#748), chapters and
 * scenes together, so an adventure holding either is not empty.
 */
export function PlaysetStory(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  const { playsetId, onCountChange } = props;
  const [state, setState] = useState<StoryState>({ status: "loading" });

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
  }, [playsetId]);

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
      {state.status === "ready" && state.chapters.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No chapters yet.
        </Typography>
      )}
      {state.status === "ready" && (
        <Stack spacing={2}>
          {state.chapters.map((view, index) => (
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
        </Stack>
      )}
    </Box>
  );
}
