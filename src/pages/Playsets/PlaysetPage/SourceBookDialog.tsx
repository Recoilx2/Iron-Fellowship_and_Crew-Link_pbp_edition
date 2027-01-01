import { Box, Button, LinearProgress, Stack, TextField, Typography } from "@mui/material";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { FormFrame } from "components/shared/FormFrame";
import { DropTarget } from "components/shared/DropTarget";
import { shownReference } from "functions/errorReference";
import type { BookProblem } from "../../../../supabase/functions/shared/bookSplitter.ts";
import {
  SOURCE_BOOK_ACCEPT,
  SOURCE_BOOK_ACCEPT_DESCRIPTION,
  SOURCE_BOOK_MAX_BYTES,
  SOURCE_BOOK_MAX_LABEL,
  SOURCE_BOOK_SUBJECT_NOUN,
  saveSourceBook,
  sourceBookKeyFor,
  sourceBookTitleFrom,
} from "api-calls/playsets/saveSourceBook";

/**
 * The adventure page's Add source book and Replace dialog (#848, spec
 * #708, user story 12): the creator drops or picks a Markdown or text
 * file of up to 5 MB through the shared drop target, the book's title
 * starts from the file's first heading (else its name) and the creator
 * can change it, and Save splits the text with the book splitter, stages
 * its sections and applies the document holding only that book, the way
 * package import does.
 *
 * Replacing keeps the book's own key, so every scene's passage link
 * resolves again by section key; adding makes the key from the title by
 * the key rule, numbered when another book of the adventure already has
 * it. A splitter problem (a repeated explicit key, an invalid one) lists
 * its line numbers and writes nothing, leaving the creator to fix the
 * file. Progress shows while the book stages, and a failed staging or
 * apply discards the staging and says one generic line with the "ref:"
 * of the log line that carries the details.
 */

/** The one line a failed save shows, before its "ref:" code (story 38). */
const SAVE_FAILED = "The source book could not be saved.";

/** The refusal when Save runs with no file yet. */
const NO_FILE = "Choose a Markdown or text file first.";

/** The refusal when Save runs with no title. */
const NO_TITLE = "A source book needs a title.";

export interface SourceBookDialogProps {
  playsetId: string;
  /** The book being replaced: its key is kept. Absent when adding one. */
  book?: { key: string; title: string };
  /** The keys the adventure's books already have, for a new book's key. */
  takenKeys: string[];
  /** A file dropped or picked on the section's own drop zone. */
  initialFile?: File;
  /** Runs once a save lands, for the host to close and reload its list. */
  onSaved: () => void;
  onCancel: () => void;
}

/** What the dialog holds once a file is read: its name and text. */
interface ReadFile {
  name: string;
  text: string;
}

export function SourceBookDialog(props: SourceBookDialogProps) {
  const { playsetId, book, takenKeys, onCancel } = props;
  const [file, setFile] = useState<File | null>(props.initialFile ?? null);
  const [read, setRead] = useState<ReadFile | null>(null);
  const [title, setTitle] = useState(book?.title ?? "");
  const [problems, setProblems] = useState<BookProblem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reading the file is what fills the title: its first heading, else
  // its name. A file replaced before its read lands is dropped, so a
  // slow first read never overwrites the second file's title.
  useEffect(() => {
    if (!file) {
      return;
    }
    let cancelled = false;
    file
      .text()
      .then((text) => {
        if (cancelled) {
          return;
        }
        setRead({ name: file.name, text });
        setTitle(
          book?.title && book.title.trim() !== ""
            ? book.title
            : sourceBookTitleFrom(file.name, text)
        );
        setProblems([]);
        setFailure(null);
      })
      .catch(() => {
        if (!cancelled) {
          setFailure(NO_FILE);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [file, book?.title]);

  const takeFile = useCallback((chosen: File) => {
    setProblems([]);
    setFailure(null);
    setFile(chosen);
  }, []);

  const handlePicked = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const chosen = event.target.files?.[0];
      // Clearing the value lets the same file be picked again.
      event.target.value = "";
      if (chosen) {
        takeFile(chosen);
      }
    },
    [takeFile]
  );

  const save = async (): Promise<void> => {
    setProblems([]);
    setFailure(null);
    if (read === null) {
      setFailure(NO_FILE);
      return;
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle === "") {
      setFailure(NO_TITLE);
      return;
    }
    const key = book?.key ?? sourceBookKeyFor(trimmedTitle, takenKeys);
    setSaving(true);
    try {
      const result = await saveSourceBook({
        playsetId,
        key,
        title: trimmedTitle,
        text: read.text,
      });
      if (result.status === "problems") {
        setProblems(result.problems);
        return;
      }
      props.onSaved();
    } catch (error) {
      setFailure(`${SAVE_FAILED} (ref: ${shownReference(error)})`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormFrame
      title={book ? `Replace ${book.title}` : "Add source book"}
      open
      onSave={() => void save()}
      onCancel={onCancel}
      busy={saving}
      error={failure ?? undefined}
    >
      <Stack spacing={2.5}>
        {read === null ? (
          <DropTarget
            accept={SOURCE_BOOK_ACCEPT}
            maxSizeBytes={SOURCE_BOOK_MAX_BYTES}
            maxSizeLabel={SOURCE_BOOK_MAX_LABEL}
            acceptDescription={SOURCE_BOOK_ACCEPT_DESCRIPTION}
            subjectNoun={SOURCE_BOOK_SUBJECT_NOUN}
            fileInputRef={fileInputRef}
            onFile={takeFile}
            label={"Add a source book file"}
            hint={"Drop a Markdown or text file here, or choose one."}
          >
            <Button
              variant={"outlined"}
              aria-label={"Choose a source book file"}
              sx={{ minHeight: 44 }}
            >
              Choose a file
            </Button>
          </DropTarget>
        ) : (
          <>
            <Typography variant={"body2"} color={"text.secondary"}>
              {`From ${read.name}. Its headings become the book's sections.`}
            </Typography>
            <TextField
              label={"Title"}
              value={title}
              size={"small"}
              fullWidth
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
          </>
        )}
        {problems.length > 0 && (
          <Box role={"alert"} sx={{ color: "error.main" }}>
            <Typography variant={"subtitle2"}>
              {"Nothing was written. Fix these lines in the file and try again."}
            </Typography>
            <Box component={"ul"} sx={{ mt: 1, mb: 0, pl: 3 }}>
              {problems.map((problem) => (
                <Typography
                  key={`${problem.line}-${problem.message}`}
                  component={"li"}
                  variant={"body2"}
                >
                  {problem.message}
                </Typography>
              ))}
            </Box>
          </Box>
        )}
        {saving && (
          <Box>
            <LinearProgress />
            <Typography variant={"body2"} role={"status"} sx={{ mt: 1 }}>
              {"Staging the book…"}
            </Typography>
          </Box>
        )}
      </Stack>
      <input
        ref={fileInputRef}
        type={"file"}
        accept={SOURCE_BOOK_ACCEPT}
        hidden
        aria-label={"Source book file"}
        onChange={handlePicked}
      />
    </FormFrame>
  );
}
