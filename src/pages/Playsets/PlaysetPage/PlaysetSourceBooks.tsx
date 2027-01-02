import { Box, Button, Divider, Stack, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "material-ui-confirm";
import { logError } from "functions/errorReference";
import {
  listPlaysetBooks,
  type PlaysetBookView,
} from "api-calls/playsets/listPlaysetBooks";
import { deletePlaysetBook } from "api-calls/playsets/deletePlaysetBook";
import {
  SOURCE_BOOK_ACCEPT,
  SOURCE_BOOK_ACCEPT_DESCRIPTION,
  SOURCE_BOOK_MAX_BYTES,
  SOURCE_BOOK_MAX_LABEL,
  SOURCE_BOOK_SUBJECT_NOUN,
} from "api-calls/playsets/saveSourceBook";
import { DropTarget } from "components/shared/DropTarget";
import {
  HidePlaysetItemHeaderActionsContext,
  PlaysetSectionTitleRow,
} from "./PlaysetItemSection";
import { SourceBookDialog } from "./SourceBookDialog";

/**
 * The adventure page's Source books section (#848, spec #708, user
 * story 12): the adventure's books, each with its title, how many
 * headings it was split into and how big it is, and, for the creator,
 * Replace and Delete (which asks first). Add source book sits at the top
 * right of the panel once there are books; an adventure with none shows
 * the drop zone itself, so the first book arrives by dropping a file on
 * it or by choosing one.
 *
 * Adding and replacing open the one source book dialog (#848), which
 * stages the sections and applies a document holding only that book;
 * replacing keeps the book's key, so a scene's passage link resolves
 * again by section key. The count is reported upward as every item
 * section's is, so the section list and the phone hub show it. A row has
 * no Open yet: the reader is the reader ticket's, and a button that
 * opened nothing would be worse than none.
 */

/** A book's size in plain words: "820 bytes", "34.2 KB", "1.5 MB". */
function bookSizeLabel(sizeBytes: number): string {
  const oneDecimal = (value: number): string => {
    const fixed = value.toFixed(1);
    return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
  };
  if (sizeBytes < 1024) {
    return sizeBytes === 1 ? "1 byte" : `${sizeBytes} bytes`;
  }
  const kilobytes = sizeBytes / 1024;
  if (kilobytes < 1024) {
    return `${oneDecimal(kilobytes)} KB`;
  }
  return `${oneDecimal(kilobytes / 1024)} MB`;
}

/** "1 section", "12 sections": how many headings a book was split into. */
function sectionCountLabel(sectionCount: number): string {
  return sectionCount === 1 ? "1 section" : `${sectionCount} sections`;
}

type BooksState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; books: PlaysetBookView[] };

/** What the dialog is open for: adding, or replacing one of the books. */
interface DialogTarget {
  book?: { key: string; title: string };
  file?: File;
}

export function PlaysetSourceBooks(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  const { playsetId, onCountChange } = props;
  const confirm = useConfirm();
  const [state, setState] = useState<BooksState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listPlaysetBooks({ playsetId })
      .then((books) => {
        if (!cancelled) {
          setState({ status: "ready", books });
        }
      })
      .catch((error) => {
        logError("PlaysetSourceBooks", error);
        if (!cancelled) {
          setState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId, reloadCount]);

  const reload = useCallback(() => {
    setReloadCount((count) => count + 1);
  }, []);

  useEffect(() => {
    if (state.status === "ready") {
      onCountChange?.(state.books.length);
    }
  }, [state, onCountChange]);

  const handleDelete = useCallback(
    (book: PlaysetBookView) => {
      const name = book.title.trim() !== "" ? book.title : book.key;
      confirm({
        title: `Delete ${name}`,
        description:
          "Are you sure you want to delete this source book? Its sections are deleted too. This cannot be undone.",
        confirmationText: "Delete",
        confirmationButtonProps: {
          variant: "contained",
          color: "error",
        },
      })
        .then(async () => {
          setDeletingId(book.id);
          await deletePlaysetBook({ bookId: book.id });
          setState((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  books: current.books.filter(
                    (candidate) => candidate.id !== book.id
                  ),
                }
              : current
          );
        })
        .catch(() => {
          // Cancelled, or the delete call already showed the failure.
        })
        .finally(() => {
          setDeletingId(null);
        });
    },
    [confirm]
  );

  const books = state.status === "ready" ? state.books : [];
  const takenKeys = books.map((book) => book.key);

  return (
    <>
      {/*
       * The empty adventure's panel (#748) offers the first person,
       * place, lore entry and table, and hides each section's own Add
       * button while it shows. It offers no source book, so this
       * section keeps its own Add source book visible: without it an
       * adventure with one book could never gain its second.
       */}
      <HidePlaysetItemHeaderActionsContext.Provider value={false}>
        <Box>
          <PlaysetSectionTitleRow
            title={"Source books"}
            action={
              books.length > 0 ? (
                <Button
                  variant={"outlined"}
                  startIcon={<AddIcon />}
                  onClick={() => setDialog({})}
                  sx={{ minHeight: 44 }}
                >
                  Add source book
                </Button>
              ) : undefined
            }
          />
          <Box sx={{ px: 2, py: 2 }}>
            {state.status === "loading" && (
              <Typography variant={"body2"} color={"text.secondary"}>
                {"Loading source books…"}
              </Typography>
            )}
            {state.status === "failed" && (
              <Typography variant={"body2"} color={"error"}>
                {"The source books could not be loaded."}
              </Typography>
            )}
            {state.status === "ready" && books.length === 0 && (
              <Stack spacing={1.5} alignItems={"flex-start"}>
                <Typography variant={"body2"} color={"text.secondary"}>
                  {"No source books yet."}
                </Typography>
                <Typography variant={"body2"} color={"text.secondary"}>
                  {
                    "Add the adventure's book as Markdown or text, up to 5 MB. Its headings become the book's sections."
                  }
                </Typography>
                <DropTarget
                  accept={SOURCE_BOOK_ACCEPT}
                  maxSizeBytes={SOURCE_BOOK_MAX_BYTES}
                  maxSizeLabel={SOURCE_BOOK_MAX_LABEL}
                  acceptDescription={SOURCE_BOOK_ACCEPT_DESCRIPTION}
                  subjectNoun={SOURCE_BOOK_SUBJECT_NOUN}
                  onFile={(file) => setDialog({ file })}
                  onActivate={() => setDialog({})}
                  label={"Add a source book"}
                  hint={"Drop a Markdown or text file here, or choose one."}
                >
                  <Button variant={"outlined"} sx={{ minHeight: 44 }}>
                    Add source book
                  </Button>
                </DropTarget>
              </Stack>
            )}
            {state.status === "ready" && books.length > 0 && (
              <Stack>
                {books.map((book, index) => {
                  // A book with no title still needs a name to press
                  // and to read: its key stands in.
                  const name = book.title.trim() !== "" ? book.title : book.key;
                  return (
                    <Box key={book.id}>
                      {index > 0 && <Divider sx={{ my: 2 }} />}
                      <Stack
                        direction={"row"}
                        spacing={1}
                        alignItems={"center"}
                        flexWrap={"wrap"}
                      >
                        <Box sx={{ flex: "1 1 180px", minWidth: 0 }}>
                          <Typography
                            variant={"subtitle1"}
                            component={"h3"}
                            sx={{ overflowWrap: "anywhere" }}
                          >
                            {name}
                          </Typography>
                          <Typography variant={"body2"} color={"text.secondary"}>
                            {`${sectionCountLabel(
                              book.sectionCount
                            )} · ${bookSizeLabel(book.sizeBytes)}`}
                          </Typography>
                        </Box>
                        <Button
                          size={"small"}
                          aria-label={`Replace ${name}`}
                          onClick={() =>
                            setDialog({
                              book: { key: book.key, title: name },
                            })
                          }
                        >
                          Replace
                        </Button>
                        <Button
                          size={"small"}
                          color={"error"}
                          aria-label={`Delete source book ${name}`}
                          disabled={deletingId === book.id}
                          onClick={() => handleDelete(book)}
                        >
                          Delete source book
                        </Button>
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
            )}
          </Box>
        </Box>
        {dialog && (
          <SourceBookDialog
            key={dialog.book ? `replace-${dialog.book.key}` : "add"}
            playsetId={playsetId}
            {...(dialog.book ? { book: dialog.book } : {})}
            {...(dialog.file ? { initialFile: dialog.file } : {})}
            takenKeys={takenKeys}
            onCancel={() => setDialog(null)}
            onSaved={() => {
              setDialog(null);
              reload();
            }}
          />
        )}
      </HidePlaysetItemHeaderActionsContext.Provider>
    </>
  );
}
