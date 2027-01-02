import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import { RtcEditorComponent } from "./RtcEditorComponent";
import { TiptapTransformer } from "@hocuspocus/transformer";
import { useCreateRefFrom } from "hooks/useCreateRefFrom";
import {
  getHocuspocusToken,
  getHocuspocusUrl,
} from "config/hocuspocus.config";
import { logError } from "functions/errorReference";

export interface RtcRichTextEditorProps {
  id: string;
  documentName: string;
  onSave?: (documentId: string, title?: string) => Promise<boolean | void>;
  /**
   * Whether the editor is editable, decided here instead of from having
   * a save callback (ticket #428): server-persisted editors whose saves
   * never ran (world item notes) pass this with no save callback, and
   * the note server still decides who may write. When omitted, having a
   * save callback keeps its old meaning.
   */
  editable?: boolean;
  onDelete?: (id: string) => void;
  initialValue?: Uint8Array;
  showTitle?: boolean;
  /**
   * The note server owns the document bytes (character, campaign and world
   * notes, plus world descriptions): saves only carry the title, and closing
   * the tab needs no beacon save.
   */
  serverPersisted?: boolean;
  extraEditorActions?: ReactNode;
}

export function RtcRichTextEditor(props: RtcRichTextEditorProps) {
  const {
    id,
    documentName,
    onSave,
    editable,
    onDelete,
    initialValue,
    showTitle,
    serverPersisted,
    extraEditorActions,
  } = props;
  const initialValueRef = useCreateRefFrom(initialValue);

  const [yDoc, setYDoc] = useState<Y.Doc>();
  const [provider, setProvider] = useState<HocuspocusProvider>();

  const hasUnsavedChangesRef = useRef<boolean>(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const lastSavedTitleRef = useRef<string | undefined>(undefined);

  const [saving, setSaving] = useState<boolean>(false);
  // Whether the note server has answered for this document at all: its
  // first sync, or the acknowledgement of a change. Until then the note
  // has not reached the server, so the badge belongs on screen.
  const [noteServerAnswered, setNoteServerAnswered] = useState<boolean>(false);
  // How many local changes the note server has not acknowledged yet. The
  // provider counts its own handshake as one of them and reports the
  // count falling back to zero when the server acknowledges the lot
  // (ticket #801). This count alone clears the badge: the handshake's
  // "synced" reply arrives with changes possibly still pending, and
  // arrives again after a reconnect.
  const [unacknowledgedChanges, setUnacknowledgedChanges] = useState<number>(
    0
  );

  const handleSave = useCallback(
    (idToPass: string, doc: Y.Doc) => {
      if (onSave) {
        const title = showTitle ? extractTitle(doc) : undefined;
        // Server-persisted scopes only need the title: the bytes already
        // live on the server, so unchanged titles skip the write.
        if (serverPersisted && title === lastSavedTitleRef.current) {
          setHasUnsavedChanges(false);
          hasUnsavedChangesRef.current = false;
          return;
        }
        lastSavedTitleRef.current = title;
        setHasUnsavedChanges(false);
        hasUnsavedChangesRef.current = false;
        setSaving(true);
        onSave(idToPass, title)
          .catch((e) => {
            logError("RtcRichTextEditor", e);
          })
          .finally(() => {
            setSaving(false);
          });
      }
    },
    [showTitle, onSave, serverPersisted]
  );

  useEffect(() => {
    // Recreate our yDoc and Provider
    const newYDoc = new Y.Doc();
    if (initialValueRef.current) {
      Y.applyUpdate(newYDoc, initialValueRef.current);
    }
    if (showTitle) {
      lastSavedTitleRef.current = extractTitle(newYDoc);
    }

    // Any local or remote change leaves something to save: the full
    // snapshot for world notes, the title for server-persisted notes.
    newYDoc?.on("update", () => {
      setHasUnsavedChanges(true);
      hasUnsavedChangesRef.current = true;
    });

    const newProvider = new HocuspocusProvider({
      url: getHocuspocusUrl(),
      name: documentName,
      document: newYDoc,
      token: getHocuspocusToken,
      // Two signals, not one (ticket #801). The provider emits "synced"
      // when it receives the handshake's Step2 reply, which can arrive
      // while local changes are still unacknowledged, and again after a
      // reconnect. It says only that the note server answered, never that
      // the text is saved: the count of unacknowledged changes is the
      // only thing that reports that, so it alone clears the badge.
      onSynced: () => {
        setNoteServerAnswered(true);
      },
      onUnsyncedChanges: ({ number }) => {
        setUnacknowledgedChanges(number);
        if (number === 0) {
          setNoteServerAnswered(true);
        }
      },
      onAuthenticationFailed: ({ reason }) => {
        logError(
          `Note ${documentName} is not available live: ${reason ?? "not authorized"}`
        );
      },
    });

    setProvider(newProvider);
    setYDoc(newYDoc);
    setHasUnsavedChanges(false);
    setSaving(false);
    setNoteServerAnswered(false);
    setUnacknowledgedChanges(0);
    hasUnsavedChangesRef.current = false;

    return () => {
      if (hasUnsavedChangesRef.current && newYDoc) {
        handleSave(id, newYDoc);
      }
      try {
        newYDoc?.destroy();
        newProvider?.destroy();
      } catch (e) {
        // Suppress error
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentName, id, handleSave]);

  // Handle save on page unload. Server-persisted notes need no beacon: the
  // server already holds the document and writes it on its debounce.
  useEffect(() => {
    const onUnloadFunction = () => {
      if (
        document.visibilityState === "hidden" &&
        hasUnsavedChangesRef.current &&
        yDoc
      ) {
        handleSave(id, yDoc);
      }
    };
    document.addEventListener("visibilitychange", onUnloadFunction);

    return () => {
      document.removeEventListener("visibilitychange", onUnloadFunction);
    };
  }, [handleSave, yDoc, id]);

  useEffect(() => {
    let timeout: NodeJS.Timeout;
    if (yDoc && hasUnsavedChanges) {
      timeout = setTimeout(() => {
        handleSave(id, yDoc);
      }, 30 * 1000);
    }

    return () => {
      clearTimeout(timeout);
    };
  }, [yDoc, hasUnsavedChanges, handleSave, id]);

  useEffect(() => {
    if (!hasUnsavedChangesRef.current && yDoc && initialValue) {
      if (initialValue) {
        Y.applyUpdate(yDoc, initialValue);
        if (showTitle) {
          lastSavedTitleRef.current = extractTitle(yDoc);
        }
      }
    }
  }, [initialValue, yDoc, showTitle]);

  if (!yDoc || !provider) {
    return null;
  }

  return (
    <RtcEditorComponent
      readOnly={editable === undefined ? !onSave : !editable}
      provider={provider}
      doc={yDoc}
      saving={saving || !noteServerAnswered || unacknowledgedChanges > 0}
      deleteNote={onDelete ? () => onDelete(id) : undefined}
      withHeading={showTitle}
      extraEditorActions={extraEditorActions}
    />
  );
}

function extractTitle(doc: Y.Doc): string | undefined {
  const jsonContent = TiptapTransformer.fromYdoc(doc, "default");
  let currentNode = jsonContent.content?.[0];
  while (currentNode && !currentNode.text) {
    currentNode = currentNode.content?.[0];
  }
  return currentNode?.text ?? "Placeholder Title";
}
