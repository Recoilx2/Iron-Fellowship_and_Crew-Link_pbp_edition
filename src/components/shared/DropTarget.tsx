import { Box, Typography } from "@mui/material";
import {
  DragEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
  useCallback,
  useState,
} from "react";
import {
  fileMatchesAccept,
  fileTypeDisplayName,
} from "./dropTargetUtils";

export interface DropTargetProps {
  /** The file input's accept attribute, e.g. "image/*". The drop check matches it exactly. */
  accept: string;
  /** Maximum file size in bytes; over this the drop is refused. */
  maxSizeBytes: number;
  /** Human-readable size limit for the refusal message, e.g. "10 MB". */
  maxSizeLabel: string;
  /**
   * Short description of what is accepted, used in the type refusal:
   * "That file is a PDF; pick a PNG, JPEG or WebP picture".
   */
  acceptDescription: string;
  /**
   * Noun for the size refusal: "That picture is 14 MB; the limit is 10 MB".
   * Defaults to "file".
   */
  subjectNoun?: string;
  /** Called with a dropped file that passes both the type and size checks. */
  onFile: (file: File) => void;
  /** Ref to the hidden file input; click, Enter and Space open the picker through it. */
  fileInputRef: RefObject<HTMLInputElement | null>;
  /** Hint line under the control, e.g. "Drop a picture here or choose a file". */
  hint?: string;
  /** The upload control this wraps (the picker's button or area). */
  children: ReactNode;
  /**
   * What click, Enter and Space do. Defaults to opening the file picker.
   * The map background menu passes its own: opening the options menu.
   */
  onActivate?: () => void;
}

/**
 * One shared drop target for every upload in the app. It wraps an upload
 * control: dragging a file over it highlights the control, a dropped file
 * that passes the same type and size checks the picker uses goes to the
 * picker's own handler, and a refused file shows the reason in plain words
 * directly under the control. Click, Enter and Space open the file picker
 * as before. The chat composer keeps its own drop handling.
 */
export function DropTarget(props: DropTargetProps) {
  const {
    accept,
    maxSizeBytes,
    maxSizeLabel,
    acceptDescription,
    subjectNoun = "file",
    onFile,
    fileInputRef,
    hint,
    children,
    onActivate,
  } = props;

  const [isDragOver, setIsDragOver] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const openPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, [fileInputRef]);

  const activate = useCallback(() => {
    if (onActivate) {
      onActivate();
    } else {
      openPicker();
    }
  }, [onActivate, openPicker]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    },
    [activate]
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsDragOver(false);
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      if (!fileMatchesAccept(file, accept)) {
        setRefusal(
          `That file is a ${fileTypeDisplayName(file)}; pick ${acceptDescription}`
        );
        return;
      }
      if (file.size > maxSizeBytes) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        setRefusal(
          `That ${subjectNoun} is ${sizeMb} MB; the limit is ${maxSizeLabel}`
        );
        return;
      }
      setRefusal(null);
      onFile(file);
    },
    [accept, maxSizeBytes, maxSizeLabel, acceptDescription, subjectNoun, onFile]
  );

  return (
    <Box>
      <Box
        role="button"
        tabIndex={0}
        aria-label={hint ?? acceptDescription}
        data-testid="drop-target-zone"
        data-drag-over={isDragOver}
        onClick={activate}
        onKeyDown={handleKeyDown}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          display: "inline-block",
          outline: isDragOver ? "2px dashed #1976d2" : "none",
          outlineOffset: 2,
          borderRadius: 4,
          cursor: "pointer",
          minHeight: 44,
        }}
      >
        {children}
      </Box>
      {hint && (
        <Typography
          variant="caption"
          color="text.secondary"
          display="block"
          sx={{ mt: 0.5 }}
        >
          {hint}
        </Typography>
      )}
      {refusal && (
        <Typography
          role="alert"
          variant="body2"
          color="error"
          display="block"
          sx={{ mt: 0.5 }}
        >
          {refusal}
        </Typography>
      )}
    </Box>
  );
}
