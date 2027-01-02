import { Box, Button, Chip, Divider, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useStore } from "stores/store";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { putSceneInPlay } from "api-calls/world/scenes/putSceneInPlay";
import { logError } from "functions/errorReference";
import type { WorldChapterRow } from "stores/world/currentWorld/chapters/listenToWorldChapters";
import { sortedChapters } from "stores/world/currentWorld/chapters/sortedChapters";
import type {
  WorldSceneOutcome,
  WorldSceneRow,
  WorldSceneStatus,
} from "stores/world/currentWorld/scenes/listenToWorldScenes";
import { sortedScenes } from "stores/world/currentWorld/scenes/sortedScenes";

const STATUS_LABEL: Record<WorldSceneStatus, string> = {
  upcoming: "Upcoming",
  in_play: "In play",
  done: "Done",
};

/** How a done scene turned out; `none` says nothing beyond Done. */
const OUTCOME_LABEL: Record<WorldSceneOutcome, string> = {
  none: "",
  win: "Win",
  lose: "Lose",
  skip: "Skip",
};

/**
 * One scene of a chapter (#851): its title, a chip saying where it
 * stands, how it turned out when it is done, and Put in play while it
 * is still upcoming. Text fields are Markdown and stay out of raw HTML
 * by rendering through the shared renderer.
 */
function ChapterScene(props: {
  scene: WorldSceneRow;
  onPutInPlay: (sceneId: string) => void;
}) {
  const { scene, onPutInPlay } = props;
  const outcome = OUTCOME_LABEL[scene.outcome];

  return (
    <Box>
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        flexWrap="wrap"
        alignItems="center"
      >
        <Typography
          variant="subtitle1"
          component="h4"
          sx={{ overflowWrap: "anywhere", minWidth: 0 }}
        >
          {scene.title}
        </Typography>
        <Chip
          size="small"
          label={STATUS_LABEL[scene.status]}
          color={scene.status === "in_play" ? "primary" : "default"}
        />
        {outcome !== "" && (
          <Typography variant="body2" color="text.secondary">
            {outcome}
          </Typography>
        )}
      </Stack>
      {outcome !== "" && scene.outcome_note.trim() !== "" && (
        <Box sx={{ mt: 1, overflowWrap: "anywhere" }}>
          <MarkdownRenderer
            markdown={scene.outcome_note}
            typographyVariant="body2"
          />
        </Box>
      )}
      {scene.status === "upcoming" && (
        <Button
          variant="outlined"
          size="small"
          aria-label={`Put ${scene.title} in play`}
          onClick={() => onPutInPlay(scene.id)}
          sx={{ mt: 1, minWidth: 44, minHeight: 44 }}
        >
          Put in play
        </Button>
      )}
    </Box>
  );
}

/**
 * A scene in play (#851), at the top of the tab: which chapter it
 * belongs to, its title, what is at stake and how it opens, so the GM
 * reads the situation without opening anything. Several scenes can be
 * in play at once, for a split party, and each keeps its place in its
 * chapter below as well.
 */
function InPlayScene(props: {
  scene: WorldSceneRow;
  chapter?: WorldChapterRow;
}) {
  const { scene, chapter } = props;

  return (
    <Box
      sx={{
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        p: 2,
        minWidth: 0,
        bgcolor: "background.paper",
      }}
    >
      {chapter && (
        <Typography
          variant="overline"
          component="p"
          color="text.secondary"
          sx={{ display: "block", overflowWrap: "anywhere" }}
        >
          {chapter.title}
        </Typography>
      )}
      <Typography variant="h6" component="h3" sx={{ overflowWrap: "anywhere" }}>
        {scene.title}
      </Typography>
      {scene.stakes.trim() !== "" && (
        <Box sx={{ mt: 1, overflowWrap: "anywhere" }}>
          <MarkdownRenderer markdown={scene.stakes} typographyVariant="body2" />
        </Box>
      )}
      {scene.opening.trim() !== "" && (
        <Box sx={{ mt: 1, overflowWrap: "anywhere" }}>
          <MarkdownRenderer
            markdown={scene.opening}
            typographyVariant="body2"
            sx={{ fontStyle: "italic" }}
          />
        </Box>
      )}
    </Box>
  );
}

/**
 * The World page's Story tab for GMs (#851): the campaign's story as
 * the play state sees it. Every scene in play comes first, as cards
 * carrying their chapter, stakes and opening, so a split party's two
 * scenes are both there; then each chapter in story order as a panel
 * with its scenes in their order, each with a status chip, a done
 * scene's outcome and note, and Put in play on the scenes still to
 * come. Put in play saves through the world scene call and shows at
 * once; the world store's scene listener (#826) is what carries the
 * change to every GM's page. The whole tab is GM-only -- the page
 * renders it only for a world GM, and the scene tables return no rows
 * to anyone else.
 */
export function StorySection() {
  const chapterMap = useStore(
    (store) => store.worlds.currentWorld.currentWorldChapters.chapterMap
  );
  const chaptersError = useStore(
    (store) => store.worlds.currentWorld.currentWorldChapters.error
  );
  const sceneMap = useStore(
    (store) => store.worlds.currentWorld.currentWorldScenes.sceneMap
  );
  const scenesError = useStore(
    (store) => store.worlds.currentWorld.currentWorldScenes.error
  );
  const worldId = useStore(
    (store) => store.worlds.currentWorld.currentWorldId
  );

  // The scenes this GM has just put in play, shown as in play before the
  // listener's round trip lands so a tap is never a no-op; each id drops
  // out once the store's own row reads in play, or when the save fails.
  const [putInPlay, setPutInPlay] = useState<string[]>([]);
  useEffect(() => {
    setPutInPlay((ids) => {
      const left = ids.filter((id) => sceneMap[id]?.status !== "in_play");
      return left.length === ids.length ? ids : left;
    });
  }, [sceneMap]);

  const handlePutInPlay = (sceneId: string) => {
    if (!worldId) {
      logError("StorySection putSceneInPlay", "No world found");
      return;
    }
    setPutInPlay((ids) => [...ids, sceneId]);
    putSceneInPlay({ worldId, sceneId }).catch((error) => {
      // The call reports the failure to the GM itself (its snackbar);
      // the scene simply stays upcoming here.
      logError("StorySection putSceneInPlay", error);
      setPutInPlay((ids) => ids.filter((id) => id !== sceneId));
    });
  };

  const scenes = sortedScenes(sceneMap, chapterMap).map((scene) =>
    scene.status === "upcoming" && putInPlay.includes(scene.id)
      ? { ...scene, status: "in_play" as const }
      : scene
  );
  const chapters = sortedChapters(chapterMap);

  if (scenes.length === 0 && (scenesError || chaptersError)) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography color="error">The story could not be loaded.</Typography>
      </Box>
    );
  }

  if (scenes.length === 0) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography color="text.secondary">No scenes yet.</Typography>
      </Box>
    );
  }

  const inPlay = scenes.filter((scene) => scene.status === "in_play");

  return (
    <Box sx={{ p: 2, minWidth: 0 }}>
      {inPlay.length > 0 && (
        <Box
          component="section"
          aria-label="In play"
          sx={{ mb: chapters.length > 0 ? 3 : 0, minWidth: 0 }}
        >
          <Typography variant="overline" component="h2" color="text.secondary">
            {`In play (${inPlay.length})`}
          </Typography>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {inPlay.map((scene) => (
              <InPlayScene
                key={scene.id}
                scene={scene}
                chapter={chapterMap[scene.chapter_id]}
              />
            ))}
          </Stack>
        </Box>
      )}
      <Stack spacing={2}>
        {chapters.map((chapter, index) => {
          const chapterScenes = scenes.filter(
            (scene) => scene.chapter_id === chapter.id
          );
          return (
            <Box
              key={chapter.id}
              component="section"
              aria-label={`Chapter ${index + 1}: ${chapter.title}`}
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
                component="p"
                color="text.secondary"
                sx={{ display: "block", overflowWrap: "anywhere" }}
              >
                {`Chapter ${index + 1}`}
              </Typography>
              <Typography
                variant="h6"
                component="h3"
                sx={{ overflowWrap: "anywhere" }}
              >
                {chapter.title}
              </Typography>
              {chapter.summary.trim() !== "" && (
                <Box sx={{ mt: 1, overflowWrap: "anywhere" }}>
                  <MarkdownRenderer markdown={chapter.summary} />
                </Box>
              )}
              {chapterScenes.length > 0 && (
                <Stack spacing={1} sx={{ mt: 2 }}>
                  {chapterScenes.map((scene, sceneIndex) => (
                    <Box key={scene.id}>
                      {sceneIndex > 0 && <Divider sx={{ mb: 1 }} />}
                      <ChapterScene
                        scene={scene}
                        onPutInPlay={handlePutInPlay}
                      />
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>
          );
        })}
      </Stack>
    </Box>
  );
}
