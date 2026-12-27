import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Tooltip, Typography } from "@mui/material";
import ComposerIcon from "@mui/icons-material/Reply";
import {
  approximateTokensForChars,
  extractOutlineProposal,
  streamAssistantChat,
} from "api-calls/assistant/gmAssistantClient";
import {
  applyAssistantProposal,
  listenToProposals,
  proposalEventToDocument,
  saveAssistantProposalState,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import {
  applyAutoProposals,
  pendingAutoProposals,
} from "api-calls/assistant/autoApplyProposals";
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
// The post-draft shape check is shared with the server function
// (ticket #409): one source, so the card's reading and the server's
// verdict cannot drift. The check is dependency-free on purpose.
import { checkAssistantPostDraft } from "../../../../../../supabase/functions/shared/assistantProposals";

/** Groups proposals by the reply that carries them. */
function groupByMessage(
  proposals: readonly AssistantProposalDocument[]
): ReadonlyMap<string, readonly AssistantProposalDocument[]> {
  const grouped = new Map<string, AssistantProposalDocument[]>();
  for (const proposal of proposals) {
    const list = grouped.get(proposal.messageId) ?? [];
    grouped.set(proposal.messageId, [...list, proposal]);
  }
  return grouped;
}

/** Inserts or replaces one proposal in a grouped map, by its id. */
function upsertProposal(
  grouped: ReadonlyMap<string, readonly AssistantProposalDocument[]>,
  proposal: AssistantProposalDocument
): ReadonlyMap<string, readonly AssistantProposalDocument[]> {
  const next = new Map(grouped);
  const list = next.get(proposal.messageId) ?? [];
  const replaced = list.some((entry) => entry.id === proposal.id);
  next.set(
    proposal.messageId,
    replaced
      ? list.map((entry) => (entry.id === proposal.id ? proposal : entry))
      : [...list, proposal]
  );
  return next;
}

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
export function ConversationThread(props: {
  campaignId: string;
  currentModel: string;
  endpointHost: string | null;
  onTokenEstimate?: (tokens: number) => void;
  /**
   * Whether the current model takes tools (#410). False means the
   * server offered this turn no tools — the v1 fallback — so every
   * reply starts with the notice that this model can't look things up
   * or propose changes.
   */
  modelTakesTools?: boolean;
}) {
  const {
    campaignId,
    currentModel,
    endpointHost,
    onTokenEstimate,
    modelTakesTools = true,
  } = props;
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
  // The reply's proposals (ticket #407), grouped by the reply that
  // carries them: streamed proposal events land here at once, and the
  // listener keeps the saved rows (and their states) in step.
  const [proposals, setProposals] = useState<
    ReadonlyMap<string, readonly AssistantProposalDocument[]>
  >(new Map());
  const [applyingProposalId, setApplyingProposalId] = useState<string | null>(
    null
  );
  const [proposalProblems, setProposalProblems] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  const { outlineId, text: outlineText } = useOutlineDocument(campaignId);

  const openChannelId = useStore((store) => store.chat.openChannelId);
  const setDraft = useStore((store) => store.chat.setDraft);
  const setOpenChannelId = useStore((store) => store.chat.setOpenChannelId);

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
      setProposals(new Map());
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

  useEffect(() => {
    if (!selectedId) {
      return;
    }
    return listenToProposals(
      selectedId,
      {
        onProposals: (list) => setProposals(groupByMessage(list)),
        onLoaded: () => {},
      },
      () => {}
    );
  }, [selectedId]);

  // Auto-apply (#412): the server marks each world proposal auto when the
  // GM's approval mode is on auto-apply, and the browser applies it here —
  // on the event that streams it, and on opening the panel with one still
  // pending (saved while the panel was closed) — through Apply's own
  // calls, so the GM's own access rules stay the gate. A draft is never
  // marked, so it still only reaches a composer. The ids already applied
  // are kept, so a repeated row refresh never applies one twice.
  const autoApplied = useRef<Set<string>>(new Set());
  useEffect(() => {
    const waiting = pendingAutoProposals(
      [...proposals.values()].flat()
    ).filter((proposal) => !autoApplied.current.has(proposal.id));
    if (waiting.length === 0) {
      return;
    }
    for (const proposal of waiting) {
      autoApplied.current.add(proposal.id);
    }
    void applyAutoProposals({
      campaignId,
      proposals: waiting,
      onResult: (applied) =>
        setProposals((current) => upsertProposal(current, applied)),
    });
  }, [campaignId, proposals]);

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
        onEvent: (event) => {
          // A streamed proposal event lands on its reply at once; the
          // listener confirms the saved row (and its state) beside it.
          const document = proposalEventToDocument(event);
          if (document) {
            setProposals((current) => upsertProposal(current, document));
          }
        },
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

  /**
   * Sends one post draft to its channel's composer (#409): the draft's
   * channel opens and its composer holds the drafted text, unsent —
   * the same composer prefill the reply's Send to composer uses, but
   * for the channel the draft names rather than the open one. The
   * assistant never posts: no chat post is written here or anywhere
   * on the server, and the draft is marked sent on its proposal row so
   * a reload shows the same card. A draft that cannot be read or names
   * no resolved channel shows the problem and stays pending.
   */
  const sendDraftToComposer = async (
    proposal: AssistantProposalDocument
  ): Promise<void> => {
    setApplyingProposalId(proposal.id);
    setProposalProblems((current) => {
      const next = new Map(current);
      next.delete(proposal.id);
      return next;
    });
    try {
      const checked = checkAssistantPostDraft(proposal.proposal);
      if ("problem" in checked) {
        throw new Error(checked.problem);
      }
      const channelId = checked.proposal.channelId;
      if (!channelId) {
        throw new Error("This draft names no channel to send to.");
      }
      await saveAssistantProposalState({
        proposalId: proposal.id,
        state: "sent",
      });
      setOpenChannelId(channelId);
      setDraft(channelId, checked.proposal.text);
      setProposals((current) =>
        upsertProposal(current, { ...proposal, state: "sent" })
      );
    } catch (error) {
      setProposalProblems(
        (current) =>
          new Map(current).set(
            proposal.id,
            error instanceof Error ? error.message : "The send failed."
          )
      );
    } finally {
      setApplyingProposalId(null);
    }
  };

  // A proposal card's primary action depends on its kind (#409): a
  // post draft sends to its channel's composer and is marked sent,
  // while a campaign-item proposal applies through the GM's own calls.
  const activateProposal = (proposal: AssistantProposalDocument): void => {
    if (proposal.kind === "post-draft") {
      void sendDraftToComposer(proposal);
    } else {
      void applyProposal(proposal);
    }
  };

  // Apply creates the proposed item through the GM's own world calls
  // and marks the proposal applied; a refusal shows on the card while
  // the proposal stays pending (#407).
  const applyProposal = async (
    proposal: AssistantProposalDocument
  ): Promise<void> => {
    setApplyingProposalId(proposal.id);
    setProposalProblems((current) => {
      const next = new Map(current);
      next.delete(proposal.id);
      return next;
    });
    try {
      await applyAssistantProposal({ campaignId, proposal });
      setProposals((current) =>
        upsertProposal(current, { ...proposal, state: "applied" })
      );
    } catch (error) {
      setProposalProblems(
        (current) =>
          new Map(current).set(
            proposal.id,
            error instanceof Error ? error.message : "The apply failed."
          )
      );
    } finally {
      setApplyingProposalId(null);
    }
  };

  const dismissProposal = async (
    proposal: AssistantProposalDocument
  ): Promise<void> => {
    try {
      await saveAssistantProposalState({
        proposalId: proposal.id,
        state: "dismissed",
      });
      setProposals((current) =>
        upsertProposal(current, { ...proposal, state: "dismissed" })
      );
    } catch {
      // The listener keeps the saved state; a failed save leaves the
      // card pending, as the outline revision's dismissal does.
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
      assistantReplyNotice={
        modelTakesTools
          ? undefined
          : "This model can't look things up or propose changes."
      }
      proposalCards={{
        proposals,
        onApply: activateProposal,
        onDismiss: (proposal) => void dismissProposal(proposal),
        applyingId: applyingProposalId,
        problems: proposalProblems,
      }}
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
