import { Box, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { FormFrame } from "components/shared/FormFrame";
import { shownReference } from "functions/errorReference";

/**
 * The scene form (#839, spec #708, user stories 1 and 20): the one
 * form for a scene the creator builds by hand, shown on the adventure
 * page now and reused by a campaign's copy of the story and by Spec
 * 3's review screen. It takes the scene it edits (`scene`, its id
 * absent for a new one), the chapters the creator can put it in, and
 * an adapter, so the form itself knows nothing about adventures,
 * campaigns or the database: the host it is opened from supplies the
 * adapter that writes and deletes it.
 *
 * The fields are what a scene is, all Markdown except the title: its
 * title, the chapter it sits in, how it opens (where read-aloud text
 * belongs), what is at stake, what is meant to happen, what follows if
 * it goes well, badly or is skipped (grouped as the scene's outcomes)
 * and the GM's notes. Choosing another chapter moves the scene to the
 * end of that chapter, so each chapter choice carries the position a
 * scene entering it takes; staying in its own chapter keeps the place
 * the scene already holds.
 *
 * Saving goes through the adapter under the id the form picks when it
 * opens (the scene's own id for an edit, a fresh uuid for a new
 * scene), held in state so a retry after a failed or lost save updates
 * that one scene instead of adding a second. A failed save keeps every
 * field on screen and says so in one generic line with the code of the
 * log line that carries the details: the database's own wording never
 * reaches the creator. `onSaved` runs once a save lands, for the host
 * to close the form and reload its list.
 */

/** A scene as the form holds and saves it. */
export interface SceneValues {
  /** The scene's id; absent for one being made. */
  id?: string;
  /** The chapter the scene sits in. */
  chapterId: string;
  /** The scene's position within its chapter. */
  sortOrder: number;
  title: string;
  /** How it opens; read-aloud text belongs here (Markdown). */
  opening: string;
  /** What is at stake (Markdown). */
  stakes: string;
  /** What is meant to happen (Markdown). */
  intent: string;
  /** What follows if it goes well (Markdown). */
  winOutcome: string;
  /** What follows if it goes badly (Markdown). */
  loseOutcome: string;
  /** What follows if it is skipped (Markdown). */
  skipOutcome: string;
  /** The GM's own notes (Markdown). */
  notes: string;
}

/** A scene with the id the form fixed when it opened. */
export type SavedScene = SceneValues & { id: string };

/** One chapter the creator can put the scene in. */
export interface SceneChapterChoice {
  id: string;
  title: string;
  /** The position a scene moved into this chapter takes: after its last scene. */
  nextSortOrder: number;
}

/** The form's save: what the host writes for this scene. */
export type SceneSaveAdapter = (scene: SavedScene) => Promise<void>;

/**
 * The scene form's adapter: the host's writes for one adventure's
 * scenes. `save` writes the scene the form holds; the host also uses
 * `delete` for a scene row's Delete, so the form's fields and the
 * story's rows both write through one place. A refusal rejects, so the
 * form stays open and nothing is written.
 */
export interface SceneFormAdapter {
  save: SceneSaveAdapter;
  delete: (sceneId: string) => Promise<void>;
}

export interface SceneFormProps {
  /** The scene being edited, or one being made (its id absent). */
  scene: SceneValues;
  /** The adventure's chapters, in story order, as the scene can pick them. */
  chapters: SceneChapterChoice[];
  adapter: SceneFormAdapter;
  /** Runs once a save lands, for the host to close the form and reload. */
  onSaved: () => void;
  onCancel: () => void;
}

export function SceneForm(props: SceneFormProps) {
  const { scene, chapters, adapter, onSaved, onCancel } = props;
  // Fixed at opening: every save of this form carries this id, so a
  // reply lost on the way leaves no second scene behind.
  const [sceneId] = useState(scene.id ?? crypto.randomUUID());
  const [chapterId, setChapterId] = useState(scene.chapterId);
  const [title, setTitle] = useState(scene.title);
  const [opening, setOpening] = useState(scene.opening);
  const [stakes, setStakes] = useState(scene.stakes);
  const [intent, setIntent] = useState(scene.intent);
  const [winOutcome, setWinOutcome] = useState(scene.winOutcome);
  const [loseOutcome, setLoseOutcome] = useState(scene.loseOutcome);
  const [skipOutcome, setSkipOutcome] = useState(scene.skipOutcome);
  const [notes, setNotes] = useState(scene.notes);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // The frame's title reads the same for every scene, as the design's
  // screen does: the scene's own title is the first field, not the
  // heading.
  const frameTitle = scene.id ? "Edit scene" : "Add scene";

  const handleSave = async (): Promise<void> => {
    if (saving) {
      return;
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle === "") {
      setProblem("A scene needs a title.");
      return;
    }
    setProblem(null);
    // Its own chapter keeps the place the scene holds; any other
    // chapter takes it at that chapter's end.
    const sortOrder =
      chapterId === scene.chapterId
        ? scene.sortOrder
        : (chapters.find((chapter) => chapter.id === chapterId)?.nextSortOrder ??
          0);
    setSaving(true);
    try {
      await adapter.save({
        id: sceneId,
        chapterId,
        sortOrder,
        title: trimmedTitle,
        opening,
        stakes,
        intent,
        winOutcome,
        loseOutcome,
        skipOutcome,
        notes,
      });
      onSaved();
    } catch (error) {
      // The user reads the generic sentence and the reference the
      // failure logged (story 38): details stay in the log.
      setProblem(`Failed to save the scene. (ref: ${shownReference(error)})`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormFrame
      title={frameTitle}
      open
      onSave={() => void handleSave()}
      onCancel={onCancel}
      busy={saving}
      error={problem ?? undefined}
    >
      <Stack
        spacing={2.5}
        sx={{
          // Static labels, as the hand-edit forms use (#743): a
          // floated MUI label is absolutely positioned, so one
          // straddling the bottom of the frame's scroll area paints
          // over the footer bar instead of clipping with the scroll
          // box.
          "& .MuiInputLabel-root": {
            position: "static",
            transform: "none",
          },
        }}
      >
        <TextField
          label={"Title"}
          value={title}
          size={"small"}
          fullWidth
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        <TextField
          select
          label={"Chapter"}
          value={chapterId}
          size={"small"}
          fullWidth
          onChange={(event) => setChapterId(event.currentTarget.value)}
          SelectProps={{ native: true }}
          sx={{ "& .MuiOutlinedInput-root": { minHeight: 44 } }}
        >
          {chapters.map((chapter) => (
            <option key={chapter.id} value={chapter.id}>
              {chapter.title}
            </option>
          ))}
        </TextField>
        <TextField
          label={"How it opens"}
          value={opening}
          size={"small"}
          fullWidth
          multiline
          minRows={3}
          helperText={"Read-aloud text belongs here."}
          onChange={(event) => setOpening(event.currentTarget.value)}
        />
        <TextField
          label={"What's at stake"}
          value={stakes}
          size={"small"}
          fullWidth
          multiline
          minRows={2}
          onChange={(event) => setStakes(event.currentTarget.value)}
        />
        <TextField
          label={"What's meant to happen"}
          value={intent}
          size={"small"}
          fullWidth
          multiline
          minRows={2}
          onChange={(event) => setIntent(event.currentTarget.value)}
        />
        {/* The ways a scene can turn out, grouped as one outcome set
            for a screen reader without adding a heading the design's
            screen does not show. */}
        <Box
          role={"group"}
          aria-label={"Outcomes"}
          sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}
        >
          <Typography variant={"overline"} component={"p"} color={"text.secondary"}>
            Outcomes
          </Typography>
          <TextField
            label={"If it goes well"}
            value={winOutcome}
            size={"small"}
            fullWidth
            multiline
            minRows={2}
            onChange={(event) => setWinOutcome(event.currentTarget.value)}
          />
          <TextField
            label={"If it goes badly"}
            value={loseOutcome}
            size={"small"}
            fullWidth
            multiline
            minRows={2}
            onChange={(event) => setLoseOutcome(event.currentTarget.value)}
          />
          <TextField
            label={"If you skip it"}
            value={skipOutcome}
            size={"small"}
            fullWidth
            multiline
            minRows={2}
            onChange={(event) => setSkipOutcome(event.currentTarget.value)}
          />
        </Box>
        <TextField
          label={"Notes"}
          value={notes}
          size={"small"}
          fullWidth
          multiline
          minRows={2}
          onChange={(event) => setNotes(event.currentTarget.value)}
        />
      </Stack>
    </FormFrame>
  );
}
