import { Alert, Box, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  approximateTokensForChars,
  streamBuilderChat,
} from "api-calls/builder/builderClient";
import { createBuilderConversation } from "api-calls/builder/createBuilderConversation";
import { deleteBuilderConversation } from "api-calls/builder/deleteBuilderConversation";
import { fetchBuilderConversation } from "api-calls/builder/fetchBuilderConversation";
import { listBuilderConversations } from "api-calls/builder/listBuilderConversations";
import type {
  BuilderConversationWithId,
  BuilderMessageWithId,
} from "api-calls/builder/_builder.type";
import { ConversationThread } from "components/shared/Conversation/ConversationThread";
import {
  useConversationStream,
  type ConversationStreamReply,
} from "components/shared/Conversation/useConversationStream";
import { logError } from "functions/errorReference";
import { toBuilderFailure } from "./builderFailure";

// The builder server saves the reply as the stream closes (a partial
// one as stopped partway when the caller hangs up), so the read-back
// after a send can land a beat before the saved copy exists. Poll
// briefly for it instead of flashing an empty thread; the window also
// covers a stopped reply, whose save waits for the server to notice
// the hang-up on its next heartbeat.
const SAVED_REPLY_ATTEMPTS = 20;
const SAVED_REPLY_DELAY_MS = 250;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// A sent message does not move its conversation's updated_at (only an
// update of the conversation row does), so the stored list stays in
// creation order: the conversation just used is not the first row.
// Remembering the open conversation per ruleset reopens the one the
// creator last used; storage failures just fall back to the first row.
function lastConversationStorageKey(rulesetId: string): string {
  return `builderLastConversation-${rulesetId}`;
}

function readLastConversationId(rulesetId: string): string | null {
  try {
    return localStorage.getItem(lastConversationStorageKey(rulesetId));
  } catch {
    return null;
  }
}

function rememberLastConversationId(rulesetId: string, id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(lastConversationStorageKey(rulesetId), id);
    } else {
      localStorage.removeItem(lastConversationStorageKey(rulesetId));
    }
  } catch {
    return;
  }
}

/**
 * The builder page's conversation area (ticket #317): the shared
 * conversation thread (#313) wired to the builder server's chat route
 * (`/builder/chat`, #316) for one ruleset. Opening the page lists this
 * creator's conversations on the ruleset and opens the one last used
 * here (else the first listed) with its saved messages; sending
 * starts a conversation when none is open, streams the reply in with
 * Stop, and reads the saved copy back
 * once the stream settles, so a stopped reply keeps the part received
 * and a reload shows the whole conversation. There is no realtime
 * broadcast for builder rows (unlike the GM assistant's campaign
 * topics), so the read-back is the delivery path here.
 */
export function BuilderConversationArea(props: {
  uid: string;
  rulesetId: string;
}) {
  const { uid, rulesetId } = props;
  const [conversations, setConversations] = useState<
    BuilderConversationWithId[]
  >([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<BuilderMessageWithId[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  // Mirrors of the open conversation and its messages for callbacks
  // that run after a send settles, when the render closures are stale.
  const selectedIdRef = useRef<string | null>(null);
  const messagesRef = useRef<BuilderMessageWithId[]>([]);
  // Every messages read takes the next number; only the latest read
  // may put its rows on screen, so a slow earlier read never overwrites
  // a newer one.
  const fetchSeqRef = useRef(0);

  const applyMessages = useCallback((next: BuilderMessageWithId[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const selectConversation = useCallback(
    (id: string | null) => {
      selectedIdRef.current = id;
      setSelectedId(id);
      rememberLastConversationId(rulesetId, id);
    },
    [rulesetId]
  );

  const loadMessages = useCallback(
    async (conversationId: string): Promise<BuilderMessageWithId[] | null> => {
      const seq = fetchSeqRef.current + 1;
      fetchSeqRef.current = seq;
      try {
        const result = await fetchBuilderConversation({ conversationId });
        if (
          seq !== fetchSeqRef.current ||
          selectedIdRef.current !== conversationId
        ) {
          return null;
        }
        const saved = result?.messages ?? [];
        applyMessages(saved);
        return saved;
      } catch (e) {
        logError("BuilderConversationArea", e);
        return null;
      }
    },
    [applyMessages]
  );

  useEffect(() => {
    let cancelled = false;
    listBuilderConversations({ rulesetId })
      .then((list) => {
        if (cancelled) {
          return;
        }
        setLoadFailed(false);
        setConversations(list);
        const remembered = readLastConversationId(rulesetId);
        const rememberedId =
          remembered && list.some((entry) => entry.id === remembered)
            ? remembered
            : null;
        selectConversation(rememberedId ?? list[0]?.id ?? null);
      })
      .catch((e) => {
        logError("BuilderConversationArea", e);
        if (!cancelled) {
          setLoadFailed(true);
          setConversations([]);
          selectConversation(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rulesetId, selectConversation]);

  useEffect(() => {
    if (!selectedId) {
      applyMessages([]);
      return;
    }
    applyMessages([]);
    void loadMessages(selectedId);
  }, [selectedId, applyMessages, loadMessages]);

  const ensureConversation = useCallback(async (): Promise<string> => {
    const created = await createBuilderConversation({ rulesetId });
    const now = new Date().toISOString();
    setConversations((previous) => [
      {
        id: created,
        rulesetId,
        ownerId: uid,
        title: "New conversation",
        createdAt: now,
        updatedAt: now,
      },
      ...previous,
    ]);
    selectConversation(created);
    return created;
  }, [rulesetId, selectConversation, uid]);

  const awaitSavedReply = useCallback(
    async (args: {
      conversationId: string;
      baseline: number;
      text: string;
      aborted: boolean;
    }): Promise<void> => {
      const { conversationId, baseline, text, aborted } = args;
      for (let attempt = 0; attempt < SAVED_REPLY_ATTEMPTS; attempt++) {
        if (attempt > 0) {
          await delay(SAVED_REPLY_DELAY_MS);
        }
        const saved = await loadMessages(conversationId);
        if (selectedIdRef.current !== conversationId) {
          return;
        }
        if (!saved) {
          continue;
        }
        const last = saved[saved.length - 1];
        // The saved reply landing is what counts, not its exact text:
        // the server takes one more chunk into the saved reply than
        // the browser received before a stop lands, so the saved
        // partial can be ahead of the streamed text held here.
        const replySaved =
          text.length === 0
            ? saved.length > baseline
            : saved.length > baseline + 1 && last?.role === "assistant";
        if (replySaved) {
          return;
        }
      }
      // The saved copy never landed: keep the part received on screen
      // (marked stopped when the caller stopped it) until a reload
      // reads what is really stored.
      if (text.length > 0 && selectedIdRef.current === conversationId) {
        const current = messagesRef.current;
        const savedReplyShown = current
          .slice(baseline)
          .some((message) => message.role === "assistant");
        if (!savedReplyShown) {
          applyMessages([
            ...current,
            {
              id: `local-${conversationId}-${baseline}`,
              conversationId,
              role: "assistant",
              content: text,
              stoppedPartway: aborted,
              proposal: null,
              proposalState: null,
              createdAt: new Date().toISOString(),
            },
          ]);
        }
      }
    },
    [applyMessages, loadMessages]
  );

  const streamReply: ConversationStreamReply = useCallback(
    async ({ conversationId, message, signal, onChunk }) => {
      const baseline = messagesRef.current.length;
      let result;
      try {
        result = await streamBuilderChat({
          conversationId,
          message,
          signal,
          onChunk,
        });
      } catch (error) {
        // The server saved the message before streaming; refresh from
        // what is stored, then let the failure show.
        await loadMessages(conversationId);
        throw error;
      }
      await awaitSavedReply({
        conversationId,
        baseline,
        text: result.text,
        aborted: result.aborted,
      });
      return result;
    },
    [awaitSavedReply, loadMessages]
  );

  const stream = useConversationStream({
    conversationId: selectedId,
    messages,
    streamReply,
    ensureConversation,
    toFailure: toBuilderFailure,
    estimateTokens: approximateTokensForChars,
  });

  const startConversation = async (): Promise<void> => {
    stream.clearFailure();
    try {
      await ensureConversation();
    } catch (error) {
      stream.setFailure(toBuilderFailure(error));
    }
  };

  const removeConversation = async (): Promise<void> => {
    if (!selectedId) {
      return;
    }
    const gone = selectedId;
    const kept = conversations.filter((entry) => entry.id !== gone);
    stream.clearFailure();
    try {
      await deleteBuilderConversation({ conversationId: gone });
    } catch (error) {
      stream.setFailure(toBuilderFailure(error));
      return;
    }
    setConversations(kept);
    selectConversation(kept[0]?.id ?? null);
  };

  return (
    <Box
      component={"section"}
      aria-label={"Conversation"}
      sx={{
        flex: "2 1 320px",
        display: "flex",
        flexDirection: "column",
        height: "min(720px, 72vh)",
        minHeight: 320,
      }}
    >
      <Typography variant={"h6"} component={"h2"} sx={{ pb: 1 }}>
        Conversation
      </Typography>
      {loadFailed && (
        <Alert severity={"error"} sx={{ mb: 1 }}>
          Error loading conversations.
        </Alert>
      )}
      <Box
        sx={{
          flexGrow: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          border: 1,
          borderColor: "divider",
          borderRadius: 2,
          overflow: "hidden",
        }}
      >
        <ConversationThread
          conversations={conversations}
          selectedId={selectedId}
          onSelectConversation={selectConversation}
          onNewConversation={() => void startConversation()}
          onDeleteConversation={() => void removeConversation()}
          messages={messages}
          input={stream.input}
          onInputChange={stream.setInput}
          streamingText={stream.streamingText}
          failure={stream.failure}
          onDismissFailure={stream.clearFailure}
          onSend={() => void stream.send()}
          onStop={stream.stop}
          sendLabel={"Send to builder"}
          inputPlaceholder={"Ask the builder…"}
          noConversationMessage={
            "Start a new conversation to talk through this ruleset."
          }
          emptyConversationMessage={
            "Ask the builder about this ruleset to get started."
          }
        />
      </Box>
    </Box>
  );
}
