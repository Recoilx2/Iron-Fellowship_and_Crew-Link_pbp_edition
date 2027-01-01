import { Stack, TextField } from "@mui/material";
import { useState } from "react";
import { FormFrame } from "components/shared/FormFrame";
import { shownReference } from "functions/errorReference";

/**
 * One chapter as the chapter form edits it (#884): the id the form
 * picked when it opened and the two fields the creator edits. The id
 * is what makes a retried save update the chapter it already wrote,
 * so it travels with the chapter, not with the save.
 */
export interface ChapterFormChapter {
  /** The chapter's id, chosen when the form opened. */
  id: string;
  title: string;
  /** The chapter's Markdown summary; GM only. */
  summary: string;
}

/**
 * The chapter form's save adapter: what the one chapter form hands
 * the side it is saving to, so the same form serves an adventure now
 * and a campaign (and the scene tickets) later without knowing any
 * table.
 */
export type ChapterSaveAdapter = (chapter: ChapterFormChapter) => Promise<void>;

/**
 * The one chapter form (#884): title and Markdown summary in the
 * shared form frame, saving through the adapter the host gives it.
 * The form fixes the chapter's id when it opens and sends that same
 * id on every save, so pressing Save again after a lost reply
 * updates the chapter instead of adding a second one. A failed save
 * keeps the form open, with its fields as typed, showing the generic
 * message and the reference the failure logged; a save that lands
 * reports through `onSaved` and the host closes the form.
 */
export function PlaysetChapterForm(props: {
  /** The frame's title: "Add chapter", or "Edit <the chapter's title>". */
  title: string;
  /** The chapter the form opens with, its id included. */
  chapter: ChapterFormChapter;
  save: ChapterSaveAdapter;
  /** The save landed: the host closes the form and reloads its list. */
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { chapter, save, onSaved, onCancel } = props;
  // Fixed at opening: every save of this form carries this id, so a
  // reply lost on the way leaves no second chapter behind.
  const [chapterId] = useState(chapter.id);
  const [title, setTitle] = useState(chapter.title);
  const [summary, setSummary] = useState(chapter.summary);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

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
      await save({ id: chapterId, title: trimmedTitle, summary });
      onSaved();
    } catch (error) {
      // The user reads the generic sentence and the reference the
      // failure logged (story 38): details stay in the log.
      setProblem(`Failed to save the chapter. (ref: ${shownReference(error)})`);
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
