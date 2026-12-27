import { Box, Typography, useTheme } from "@mui/material";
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
  fileSizeMB,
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
  /** Ref to the hidden file input; activation opens the picker through it. */
  fileInputRef?: RefObject<HTMLInputElement | null>;
  /**
   * What click, Enter and Space do instead of opening the file picker,
   * when the wrapped control has its own activation (the map options
   * button opens its menu).
   */
  onActivate?: () => void;
  /** Accessible name for the drop target group around the control. */
  label: string;
  /** Hint line under the control, e.g. "Drop a picture here or choose a file". */
  hint?: string;
  /** The upload control this wraps (the picker's button or area). */
  children: ReactNode;
}

/**
 * One shared drop target for every upload in the app. It wraps an upload
 * control: dragging a file over it highlights the control, a dropped file
 * that passes the same type and size checks the picker uses goes to the
 * picker's own handler, and a refused file shows the reason in plain words
 * directly under the control. The wrapped control keeps its own semantics
 * -- it stays the focusable element with its accessible name -- and click,
 * Enter and Space anywhere on the target activate it (opening the file
 * picker by default), so the picker still opens exactly as before. The
 * chat composer keeps its own drop handling.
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
    onActivate,
    label,
    hint,
    children,
  } = props;

  const theme = useTheme();
  const [isDragOver, setIsDragOver] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const activate = useCallback(() => {
    if (onActivate) {
      onActivate();
    } else {
      fileInputRef?.current?.click();
    }
  }, [onActivate, fileInputRef]);

  const handleClick = useCallback(() => {
    activate();
  }, [activate]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        // Keep the wrapped control's own activation from also firing.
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
    // Moving between the control and the target's own padding fires
    // dragleave on the control; clear only when the drag leaves the target.
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) {
      return;
    }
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
        setRefusal(
          `That ${subjectNoun} is ${fileSizeMB(file.size)} MB; the limit is ${maxSizeLabel}`
        );
        return;
      }
      setRefusal(null);
      onFile(file);
    },
    [accept, maxSizeBytes, maxSizeLabel, acceptDescription, subjectNoun, onFile]
  );

  return (
    <Box role="group" aria-label={label} display={"inline-block"}>
      <Box
        data-testid={"drop-target-zone"}
        data-drag-over={isDragOver}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          display: "inline-block",
          outline: isDragOver
            ? `2px dashed ${theme.palette.primary.main}`
            : "none",
          outlineOffset: 2,
          borderRadius: 4,
          cursor: "pointer",
          minHeight: 44,
        }}
      >
        {children}
      </Box>
      {hint && (
        <Typography variant={"caption"} display={"block"} sx={{ mt: 0.5 }}>
          {hint}
        </Typography>
      )}
      {refusal && (
        <Typography
          role={"alert"}
          variant={"body2"}
          color={"error"}
          display={"block"}
          sx={{ mt: 0.5 }}
        >
          {refusal}
        </Typography>
      )}
    </Box>
  );
}
