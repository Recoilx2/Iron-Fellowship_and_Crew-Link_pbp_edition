import { Alert, Box, Button, Checkbox, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BUILDER_DOCUMENT_TOO_LARGE_MESSAGE,
  listBuilderDocuments,
  removeBuilderDocument,
  uploadBuilderDocument,
  validateBuilderDocumentFile,
  type BuilderDocument,
} from "api-calls/rulesets/builderDocuments";
import { PDF_NO_TEXT_MESSAGE } from "api-calls/rulesets/pdfText";
import { logError } from "functions/errorReference";

function formatDocumentSize(bytes: number): string {
  const scaled = (value: number): string => {
    const text = value.toFixed(1);
    return text.endsWith(".0") ? text.slice(0, -2) : text;
  };
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${scaled(bytes / 1024)} KB`;
  }
  return `${scaled(bytes / (1024 * 1024))} MB`;
}

/**
 * The builder page's documents area (#324, PDFs #325): the ruleset's
 * uploaded documents, each with its name and size, behind an upload
 * picker for Markdown, plain-text and PDF files, and a tick beside
 * each document offering it to the conversation (#326). A refused pick (another
 * type, over 10 MB, or a PDF with no text to read) shows its message here
 * and stores nothing; upload and delete refresh the listing from storage,
 * so the list always shows what is really stored for this ruleset. The
 * page only opens for the ruleset's creator, and the bucket lets only the
 * uploader reach these files.
 */
export function BuilderDocumentsArea({
  uid,
  rulesetId,
  selectedDocumentIds,
  onSelectedDocumentIdsChange,
}: {
  uid: string;
  rulesetId: string;
  /** The documents ticked for the conversation (#326), page-owned. */
  selectedDocumentIds: string[];
  onSelectedDocumentIdsChange: (ids: string[]) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState<BuilderDocument[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  // Mirror of the ticked ids for the load callback below, which runs
  // after renders move: pruning a listing that no longer holds a
  // ticked document unticks it instead of sending a dead id.
  const selectedDocumentIdsRef = useRef(selectedDocumentIds);
  useEffect(() => {
    selectedDocumentIdsRef.current = selectedDocumentIds;
  }, [selectedDocumentIds]);

  const loadDocuments = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      try {
        const loaded = await listBuilderDocuments(uid, rulesetId);
        if (!isCancelled()) {
          setLoadFailed(false);
          setDocuments(loaded);
          const kept = selectedDocumentIdsRef.current.filter((id) =>
            loaded.some((document) => document.path === id)
          );
          if (kept.length !== selectedDocumentIdsRef.current.length) {
            onSelectedDocumentIdsChange(kept);
          }
        }
      } catch (e) {
        logError("BuilderDocumentsArea", e);
        if (!isCancelled()) {
          setLoadFailed(true);
          setDocuments([]);
        }
      }
    },
    [uid, rulesetId, onSelectedDocumentIdsChange]
  );

  useEffect(() => {
    let cancelled = false;
    void loadDocuments(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadDocuments]);

  const handleUpload = async (file: File) => {
    setFileError(null);
    const refusal = validateBuilderDocumentFile(file);
    if (refusal) {
      setFileError(refusal);
      return;
    }
    setUploading(true);
    try {
      await uploadBuilderDocument(uid, rulesetId, file);
      await loadDocuments();
    } catch (e) {
      // The upload's own refusals carry fixed client text the creator may
      // see (a PDF with no text to read, extracted text over the cap);
      // they are expected refusals shown below, so they log nothing
      // (#610). Anything else stays generic, never the raw error's
      // wording, and keeps logging.
      const refusal =
        e instanceof Error &&
        (e.message === PDF_NO_TEXT_MESSAGE ||
          e.message === BUILDER_DOCUMENT_TOO_LARGE_MESSAGE)
          ? e.message
          : null;
      if (!refusal) {
        logError("BuilderDocumentsArea", e);
      }
      setFileError(refusal ?? "Error uploading document.");
    } finally {
      setUploading(false);
    }
  };

  // Ticking a document offers it to the conversation's
  // read_document tool (#326); the tick itself is the page's state,
  // sent with each chat request and saved nowhere.
  const handleToggleDocument = (
    document: BuilderDocument,
    checked: boolean
  ) => {
    onSelectedDocumentIdsChange(
      checked
        ? [
            ...selectedDocumentIds.filter((id) => id !== document.path),
            document.path,
          ]
        : selectedDocumentIds.filter((id) => id !== document.path)
    );
  };

  const handleDelete = async (document: BuilderDocument) => {
    setFileError(null);
    setDeletingPath(document.path);
    try {
      await removeBuilderDocument(document.path);
      if (selectedDocumentIds.includes(document.path)) {
        onSelectedDocumentIdsChange(
          selectedDocumentIds.filter((id) => id !== document.path)
        );
      }
      await loadDocuments();
    } catch (e) {
      logError("BuilderDocumentsArea", e);
      setFileError(`Could not delete ${document.name}.`);
    } finally {
      setDeletingPath(null);
    }
  };

  return (
    <Box component={"section"} aria-label={"Documents"} sx={{ flex: "1 1 240px" }}>
      <Typography variant={"h6"} component={"h2"}>
        Documents
      </Typography>
      {loadFailed && (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          Error loading documents.
        </Alert>
      )}
      {fileError && (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {fileError}
        </Alert>
      )}
      <Box sx={{ mt: 1 }}>
        <Button
          variant={"outlined"}
          aria-label={"Upload document"}
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          Upload document
        </Button>
      </Box>
      <input
        ref={fileInputRef}
        type={"file"}
        accept={".md,.txt,.pdf,text/markdown,text/plain,application/pdf"}
        hidden
        aria-label={"Upload document file"}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) {
            void handleUpload(file);
          }
        }}
      />
      {documents.length === 0 ? (
        !loadFailed && (
          <Typography color={"text.secondary"} sx={{ mt: 1 }}>
            Uploaded documents will appear here.
          </Typography>
        )
      ) : (
        <Box component={"ul"} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {documents.map((document) => (
            <Box
              component={"li"}
              key={document.path}
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 2,
                py: 1.5,
                px: { xs: 2, sm: 0 },
              }}
            >
              <Checkbox
                checked={selectedDocumentIds.includes(document.path)}
                onChange={(e) =>
                  handleToggleDocument(document, e.target.checked)
                }
                inputProps={{
                  "aria-label": `Use ${document.name} in conversation`,
                }}
              />
              <Stack sx={{ flexGrow: 1 }}>
                <Typography>{document.name}</Typography>
                <Typography variant={"body2"} color={"text.secondary"}>
                  {formatDocumentSize(document.size)}
                </Typography>
              </Stack>
              <Button
                variant={"outlined"}
                size={"small"}
                aria-label={`Delete ${document.name}`}
                disabled={deletingPath === document.path}
                onClick={() => void handleDelete(document)}
              >
                Delete
              </Button>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
