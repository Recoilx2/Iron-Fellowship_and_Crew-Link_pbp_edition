import { useEffect, useState, type ReactNode } from "react";
import { Button, Tooltip, Typography } from "@mui/material";
import ComposerIcon from "@mui/icons-material/Reply";
import {
  approximateTokensForChars,
  extractOutlineProposal,
  streamAssistantChat,
} from "api-calls/assistant/gmAssistantClient";
import { listenToConversations } from "api-calls/assistant/listenToConversations";
import { listenToMessages } from "api-calls/assistant/listenToMessages";
import { createConversation } from "api-calls/assistant/createConversation";
import { deleteConversation } from "api-calls/assistant/deleteConversation";
import { toAssistantFailure } from "./assistantFailure";
import { OutlineRevision } from "./OutlineRevision";
import { saveProposalState } from "api-calls/assistant/saveProposalState";
import { useOutlineDocument } from "./useOutlineDocument";
import { useStore } from "stores/store";
import type {
  AssistantConversationWithId,
  AssistantMessageWithId,
} from "api-calls/assistant/_assistant.type";
import { ConversationThread as SharedConversationThread } from "components/shared/Conversation/ConversationThread";
import { useConversationStream } from "components/shared/Conversation/useConversationStream";

/**
 * The Chat tab's conversation thread (spec #10, tickets #130-#133): the
 * conversation header with its history menu, the streamed replies with
 * Copy and Send-to-composer, outline-revision previews on marked replies,
 * and the composer with its Revise-outline toggle and Stop button. Split
 * out of `GMAssistantPanel.tsx` (ticket #151).
 *
 * Since ticket #313 this is the GM-facing adapter on the shared
 * conversation thread: the campaign wiring lives here (which
 * conversations exist, the outline document, the revision mode, sending
 * a reply to the chat composer), and the shared thread owns the message
 * list, the send and streaming state, Stop, and the failure alert.
 */
export function ConversationThread(props: { campaignId: string; currentModel: string; endpointHost: string | null; onTokenEstimate?: (tokens: number) => void }) {
  const { campaignId, currentModel, endpointHost, onTokenEstimate } = props;
  const [conversations, setConversations] = useState<
    AssistantConversationWithId[]
  >([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessageWithId[]>([]);
  // Dedicated outline-revision mode for the next message: the server
  // includes the current outline and asks for a marked complete
  // replacement, which previews side by side below. Never guessed from
  // the wording -- the GM arms it explicitly for one send.
  const [revisionMode, setRevisionMode] = useState(false);
  // Dismissals are saved on the reply (ticket #148); this only covers the
  // moment before the saved state arrives, or a save that failed.
  const [dismissedRevisions, setDismissedRevisions] = useState<
    Record<string, boolean>
  >({});
  const { outlineId, text: outlineText } = useOutlineDocument(campaignId);

  const openChannelId = useStore((store) => store.chat.openChannelId);
  const setDraft = useStore((store) => store.chat.setDraft);

  useEffect(
    () =>
      listenToConversations(
        campaignId,
        {
          onConversations: (list) => {
            setConversations(list);
            setSelectedId((current) =>
              current && list.some((entry) => entry.id === current)
                ? current
                : (list[0]?.id ?? null)
            );
          },
          onLoaded: () => {},
        },
        () => {}
      ),
    [campaignId]
  );

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }
    return listenToMessages(
      selectedId,
      {
        onMessages: setMessages,
        onLoaded: () => {},
      },
      () => {}
    );
  }, [selectedId]);

  const stream = useConversationStream({
    conversationId: selectedId,
    messages,
    streamReply: ({ conversationId, message, signal, onChunk }) =>
      streamAssistantChat({
        conversationId,
        message,
        ...(revisionMode ? { mode: "outline-revision" as const } : {}),
        signal,
        onChunk,
      }),
    ensureConversation: async () => {
      const created = await createConversation({ campaignId });
      setSelectedId(created);
      return created;
    },
    toFailure: toAssistantFailure,
    estimateTokens: approximateTokensForChars,
    onTokenEstimate,
    onSendSettled: () => setRevisionMode(false),
  });

  const startConversation = async (): Promise<void> => {
    stream.clearFailure();
    try {
      setSelectedId(await createConversation({ campaignId }));
    } catch (error) {
      stream.setFailure(toAssistantFailure(error));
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
      await deleteConversation({ conversationId: gone });
    } catch (error) {
      stream.setFailure(toAssistantFailure(error));
      return;
    }
    setConversations(kept);
    setSelectedId(kept[0]?.id ?? null);
  };

  const sendToComposer = (text: string): void => {
    if (openChannelId) {
      setDraft(openChannelId, text);
    }
  };

  const renderAssistantActions = (
    message: AssistantMessageWithId
  ): ReactNode => (
    <Tooltip
      title={
        openChannelId
          ? "Fill the chat composer with this reply"
          : "Open a channel first"
      }
    >
      <span>
        <Button
          size={"small"}
          startIcon={<ComposerIcon />}
          disabled={!openChannelId}
          onClick={() => sendToComposer(message.content)}
          aria-label={"Send to composer"}
        >
          Send to composer
        </Button>
      </span>
    </Tooltip>
  );

  const renderMessageExtra = (
    message: AssistantMessageWithId
  ): ReactNode => {
    if (message.role !== "assistant" || !message.content) {
      return null;
    }
    const proposed = extractOutlineProposal(message.content);
    if (!proposed || !outlineId) {
      return null;
    }
    if (
      message.proposalState === "dismissed" ||
      dismissedRevisions[message.id]
    ) {
      return (
        <Typography
          variant={"caption"}
          color={"text.secondary"}
          display={"block"}
          sx={{ mt: 0.5 }}
        >
          Outline revision dismissed.
        </Typography>
      );
    }
    return (
      <OutlineRevision
        campaignId={campaignId}
        outlineId={outlineId}
        current={outlineText}
        proposed={proposed}
        proposal={{
          state: message.proposalState,
          appliedVersionId: message.appliedVersionId,
        }}
        onProposalChange={(outcome) =>
          saveProposalState({
            messageId: message.id,
            ...outcome,
          })
        }
        onDiscard={() =>
          setDismissedRevisions((dismissed) => ({
            ...dismissed,
            [message.id]: true,
          }))
        }
      />
    );
  };

  return (
    <SharedConversationThread
      conversations={conversations}
      selectedId={selectedId}
      onSelectConversation={setSelectedId}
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
      sendLabel={"Send to assistant"}
      inputPlaceholder={
        revisionMode ? "How should the outline change?" : "Ask the assistant…"
      }
      caption={`Drafts use ${currentModel || "the default model"}. ${
        endpointHost
          ? `Requests go to ${endpointHost} via this server.`
          : "Requests go to this server's configured endpoint."
      } Players never see the assistant.`}
      noConversationMessage={"Start a new conversation to think the story through."}
      emptyConversationMessage={"Ask the assistant anything about your campaign."}
      renderAssistantActions={renderAssistantActions}
      renderMessageExtra={renderMessageExtra}
      composerExtra={
        <Tooltip
          title={
            revisionMode
              ? "Revision mode on: the next send asks for an outline revision"
              : "Send the next message as an outline revision"
          }
        >
          <span>
            <Button
              size={"small"}
              variant={revisionMode ? "contained" : "outlined"}
              disabled={stream.streamingText !== null}
              onClick={() => setRevisionMode((on) => !on)}
              aria-label={"Revise outline"}
              aria-pressed={revisionMode}
            >
              Revise outline
            </Button>
          </span>
        </Tooltip>
      }
    />
  );
}
