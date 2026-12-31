import { Box, Button, Typography, useTheme } from "@mui/material";
import {
  ChangeEvent,
  DragEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
  useCallback,
  useRef,
  useState,
} from "react";
import {
  fileMatchesAccept,
  fileSizeMB,
  fileTypeDisplayName,
} from "./dropTargetUtils";

/** One accepted file from a folder-mode drop or pick, with its path relative to the dropped or chosen folder. */
export interface DroppedFolderFile {
  file: File;
  path: string;
}

/** One file a folder-mode drop or pick refused, by its relative path and the plain reason. */
export interface RefusedDroppedFile {
  path: string;
  reason: string;
}

/** What folder mode hands the caller: the accepted files and the refused ones, each by path. */
export interface DroppedFolder {
  files: DroppedFolderFile[];
  refused: RefusedDroppedFile[];
}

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
  /**
   * Folder mode, opted into by the caller: a dropped folder (walked
   * recursively) or several dropped files, and a folder chosen through
   * "Choose a folder", go to `onFiles` instead of `onFile`, each file with
   * its path relative to the dropped or chosen folder and each refused
   * file with its reason. The caller decides what to show for refusals.
   */
  folder?: boolean;
  /** Folder mode's handler; see `folder`. */
  onFiles?: (dropped: DroppedFolder) => void;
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

/** Paths handed to folder-mode callers: forward slashes, never a leading slash. */
function normalizeDroppedPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/^\.\//, "");
}

/**
 * The path of a file from the folder picker: its `webkitRelativePath` is
 * "<chosen folder>/sub/file", and the caller wants it relative to that
 * folder, like a dropped folder gives. Without one, the file's own name.
 */
function pathFromPickedFile(file: File): string {
  const relativePath =
    (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
  const normalized = normalizeDroppedPath(relativePath);
  const slash = normalized.indexOf("/");
  if (slash >= 0) {
    return normalized.slice(slash + 1) || file.name;
  }
  return normalized || file.name;
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise<File>((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readEntryBatch(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  return new Promise<FileSystemEntry[]>((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
}

/** Every entry inside a dropped directory, batch by batch until it is drained. */
async function readAllEntries(
  directory: FileSystemDirectoryEntry
): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const entries: FileSystemEntry[] = [];
  let batch = await readEntryBatch(reader);
  while (batch.length > 0) {
    entries.push(...batch);
    batch = await readEntryBatch(reader);
  }
  return entries;
}

/**
 * Every file inside one dropped entry, recursively, with paths relative to
 * the dropped folder (a top-level file keeps its name; `prefix` is the
 * entry's own path from that folder). An entry that cannot be read is
 * refused by path with its reason, like a file failing the checks.
 */
async function collectEntryFiles(
  entry: FileSystemEntry,
  prefix: string
): Promise<DroppedFolder> {
  const ownPath = normalizeDroppedPath(prefix || entry.name);
  if (entry.isFile) {
    try {
      const file = await entryFile(entry as FileSystemFileEntry);
      return { files: [{ file, path: ownPath }], refused: [] };
    } catch {
      return {
        files: [],
        refused: [{ path: ownPath, reason: "That file could not be read" }],
      };
    }
  }
  if (entry.isDirectory) {
    let children: FileSystemEntry[];
    try {
      children = await readAllEntries(entry as FileSystemDirectoryEntry);
    } catch {
      return {
        files: [],
        refused: [{ path: ownPath, reason: "That folder could not be read" }],
      };
    }
    const collected: DroppedFolder = { files: [], refused: [] };
    for (const child of children) {
      const childPrefix = prefix ? `${prefix}/${child.name}` : child.name;
      const nested = await collectEntryFiles(child, childPrefix);
      collected.files.push(...nested.files);
      collected.refused.push(...nested.refused);
    }
    return collected;
  }
  return { files: [], refused: [] };
}

/**
 * Every file in a drop, walked through the browser's drag-and-drop entries
 * when it offers them; otherwise the dropped files themselves, each with
 * its own name (or its picker's relative path) as its path.
 */
async function collectDroppedFiles(
  dataTransfer: DataTransfer | null
): Promise<DroppedFolder> {
  const entries = Array.from(dataTransfer?.items ?? [])
    .map((item) => item.webkitGetAsEntry())
    .filter((entry): entry is FileSystemEntry => entry !== null);
  if (entries.length > 0) {
    const collected: DroppedFolder = { files: [], refused: [] };
    for (const entry of entries) {
      const nested = await collectEntryFiles(entry, "");
      collected.files.push(...nested.files);
      collected.refused.push(...nested.refused);
    }
    return collected;
  }
  return {
    files: Array.from(dataTransfer?.files ?? []).map((file) => ({
      file,
      path: pathFromPickedFile(file),
    })),
    refused: [],
  };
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
 * chat composer keeps its own drop handling. In folder mode the same
 * checks run per file over a whole dropped or chosen folder, and the
 * accepted files and the refused ones go to `onFiles` by relative path
 * instead of the single-file handler and refusal line.
 */
export function DropTarget(props: DropTargetProps) {
  const {
    accept,
    maxSizeBytes,
    maxSizeLabel,
    acceptDescription,
    subjectNoun = "file",
    onFile,
    folder,
    onFiles,
    fileInputRef,
    onActivate,
    label,
    hint,
    children,
  } = props;

  const theme = useTheme();
  const [isDragOver, setIsDragOver] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const internalFolderInputRef = useRef<HTMLInputElement | null>(null);

  /** The plain refusal reason for one file, or null when it passes both checks. */
  const refusalFor = useCallback(
    (file: File): string | null => {
      if (!fileMatchesAccept(file, accept)) {
        return `That file is a ${fileTypeDisplayName(file)}; pick ${acceptDescription}`;
      }
      if (file.size > maxSizeBytes) {
        return `That ${subjectNoun} is ${fileSizeMB(file.size)} MB; the limit is ${maxSizeLabel}`;
      }
      return null;
    },
    [accept, acceptDescription, maxSizeBytes, maxSizeLabel, subjectNoun]
  );

  /** Splits folder-mode candidates into accepted files and refused ones, by path. */
  const partitionFiles = useCallback(
    (candidates: DroppedFolderFile[]): DroppedFolder => {
      const files: DroppedFolderFile[] = [];
      const refused: RefusedDroppedFile[] = [];
      for (const candidate of candidates) {
        const reason = refusalFor(candidate.file);
        if (reason) {
          refused.push({ path: candidate.path, reason });
        } else {
          files.push(candidate);
        }
      }
      return { files, refused };
    },
    [refusalFor]
  );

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
    async (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsDragOver(false);
      if (folder && onFiles) {
        setRefusal(null);
        const collected = await collectDroppedFiles(event.dataTransfer);
        const partitioned = partitionFiles(collected.files);
        onFiles({
          files: partitioned.files,
          refused: [...collected.refused, ...partitioned.refused],
        });
        return;
      }
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      const reason = refusalFor(file);
      if (reason) {
        setRefusal(reason);
        return;
      }
      setRefusal(null);
      onFile(file);
    },
    [folder, onFiles, partitionFiles, refusalFor, onFile]
  );

  const handleFolderChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const candidates = Array.from(event.target.files ?? []).map((file) => ({
        file,
        path: pathFromPickedFile(file),
      }));
      setRefusal(null);
      onFiles?.(partitionFiles(candidates));
      // Clearing the value lets the same folder be chosen again.
      event.target.value = "";
    },
    [onFiles, partitionFiles]
  );

  const openFolderPicker = useCallback(() => {
    internalFolderInputRef.current?.click();
  }, []);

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
      {folder && onFiles && (
        <Box sx={{ mt: 1 }}>
          <input
            data-testid={"drop-target-folder-input"}
            type={"file"}
            accept={accept}
            multiple
            hidden
            onChange={handleFolderChange}
            ref={(element) => {
              internalFolderInputRef.current = element;
              // React's types have no `webkitdirectory`; it is what makes
              // the browser offer its own folder picker.
              if (element) element.setAttribute("webkitdirectory", "");
            }}
          />
          <Button
            type={"button"}
            variant={"outlined"}
            data-testid={"drop-target-folder-button"}
            onClick={openFolderPicker}
          >
            Choose a folder
          </Button>
        </Box>
      )}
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
