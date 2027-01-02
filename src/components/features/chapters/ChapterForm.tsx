import { Stack, TextField } from "@mui/material";
import { useState } from "react";
import { FormFrame } from "components/shared/FormFrame";
import { EditedElsewhereError } from "functions/concurrentEdits";
import { shownReference } from "functions/errorReference";

/**
 * The chapter form (#884, spec #708, user stories 1 and 20): the one
 * form for a chapter the creator builds by hand, shown on the
 * adventure page now and reused by a campaign's copy of the story. It
 * takes the chapter it edits (`chapter`, its id absent for a new one)
 * and a save adapter, so the form itself knows nothing about
 * adventures, campaigns or the database: the host it is opened from
 * supplies the adapter that writes it.
 *
 * The fields are what a chapter is: its title and its summary, a
 * Markdown line or few that render through the app's Markdown
 * renderer. The form sends no story position: a new chapter is appended
 * after the adventure's last one by the database, and an edit writes
 * the two fields alone, so two creators editing the same adventure at
 * once do not overwrite each other's order. Saving goes through the
 * adapter under the id the form picks when it opens (the chapter's own
 * id for an edit, a fresh uuid for a new chapter), held in state so a
 * retry after a failed or lost save updates that one chapter instead of
 * adding a second. A failed save keeps every field on screen and says
 * so in one generic line with the code of the log line that carries the
 * details: the database's own wording never reaches the creator. When
 * the save finds the chapter gone -- someone else deleted it while this
 * form was open -- the form says so plainly and keeps every field as
 * typed. `onSaved` runs once a save lands, for the host to close the
 * form and reload its list.
 */

/** A chapter as the form holds and saves it. */
export interface ChapterValues {
  /** The chapter's id; absent for one being made. */
  id?: string;
  title: string;
  /** The chapter's Markdown summary; GM only. */
  summary: string;
}

/** A chapter with the id the form fixed when it opened. */
export type SavedChapter = ChapterValues & { id: string };

/**
 * The chapter form's save adapter: what the form hands the side it is
 * saving to, so the same form serves an adventure now and a campaign
 * (and the scene tickets) later without knowing any table.
 */
export type ChapterSaveAdapter = (chapter: SavedChapter) => Promise<void>;

/**
 * The chapter form's adapter: `add` writes a chapter the form opened to
 * make (appended after the adventure's last one) and `save` writes an
 * edit of one it opened. A refusal rejects, so the form stays open and
 * nothing is written.
 */
export interface ChapterFormAdapter {
  add: ChapterSaveAdapter;
  save: ChapterSaveAdapter;
}

export function ChapterForm(props: {
  /** The frame's title: "Add chapter", or "Edit <the chapter's title>". */
  title: string;
  chapter: ChapterValues;
  adapter: ChapterFormAdapter;
  /** The save landed: the host closes the form and reloads its list. */
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { chapter, adapter, onSaved, onCancel } = props;
  // Fixed at opening: every save of this form carries this id, so a
  // reply lost on the way leaves no second chapter behind.
  const [chapterId] = useState(chapter.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(chapter.title);
  const [summary, setSummary] = useState(chapter.summary);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A chapter being made is added, one opened from the story is edited.
  const write = chapter.id ? adapter.save : adapter.add;

  const handleSave = async (): Promise<void> => {
    if (saving) {
      return;
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle === "") {
      setProblem("A chapter needs a title.");
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      await write({ id: chapterId, title: trimmedTitle, summary });
      onSaved();
    } catch (error) {
      if (error instanceof EditedElsewhereError) {
        // Someone else deleted this chapter while the form was open: the
        // fields stay as typed, and the plain sentence says why it did
        // not save.
        setProblem(error.message);
      } else {
        // The user reads the generic sentence and the reference the
        // failure logged (story 38): details stay in the log.
        setProblem(
          `Failed to save the chapter. (ref: ${shownReference(error)})`
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormFrame
      title={props.title}
      open
      onSave={() => void handleSave()}
      onCancel={onCancel}
      busy={saving}
      error={problem ?? undefined}
    >
      <Stack
        spacing={2.5}
        sx={{
          // Static labels, as the proposal edit form's hand mode does
          // (#743): a floated MUI label is absolutely positioned, so
          // one straddling the bottom of the frame's scroll area
          // paints over the footer bar instead of clipping with the
          // scroll box.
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
          label={"Summary"}
          value={summary}
          size={"small"}
          fullWidth
          multiline
          minRows={4}
          helperText={"Markdown. Renders as the chapter's summary."}
          onChange={(event) => setSummary(event.currentTarget.value)}
        />
      </Stack>
    </FormFrame>
  );
}
