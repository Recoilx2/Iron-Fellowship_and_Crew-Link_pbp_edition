import { Alert, Box, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  approximateTokensForChars,
  fetchBuilderModels,
  streamBuilderChat,
  type BuilderModelOption,
} from "api-calls/builder/builderClient";
import {
  fetchBuilderSettings,
  saveBuilderSettings,
} from "api-calls/builder/builderSettings";
import { createBuilderConversation } from "api-calls/builder/createBuilderConversation";
import { deleteBuilderConversation } from "api-calls/builder/deleteBuilderConversation";
import { fetchBuilderConversation } from "api-calls/builder/fetchBuilderConversation";
import { listBuilderConversations } from "api-calls/builder/listBuilderConversations";
import { saveBuilderProposalState } from "api-calls/builder/saveBuilderProposalState";
import type {
  BuilderConversationWithId,
  BuilderMessageWithId,
  BuilderProposalState,
} from "api-calls/builder/_builder.type";
import { applyRulesetChange } from "api-calls/rulesets/applyRulesetChange";
import { dataswornPackageProblem } from "data/mountedRulesets";
import {
  applyChange,
  type RulesetChange,
  type RulesetContent,
  type RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import { ProposalCard } from "./ProposalCard";
import { withReference } from "components/shared/Conversation/conversationFailure";
import { ConversationModelPicker } from "components/shared/Conversation/ConversationModelPicker";
import { ConversationThread } from "components/shared/Conversation/ConversationThread";
import {
  useConversationStream,
  type ConversationStreamReply,
} from "components/shared/Conversation/useConversationStream";
import { logError } from "functions/errorReference";
import { toBuilderFailure } from "./builderFailure";
import { asRecord } from "./asRecord";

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
 * The proposal a saved message carries (#319): the change it saved,
 * plus the server's problem for an invalid one. A proposal saved in
 * any other shape is read as the change itself, so the card refuses
 * what it cannot read instead of this area throwing.
 */
function savedProposalOf(
  message: BuilderMessageWithId
): { change: unknown; problem?: string } | null {
  if (message.proposal === null || message.proposal === undefined) {
    return null;
  }
  const saved = asRecord(message.proposal);
  if (saved && "change" in saved) {
    const problem =
      typeof saved.problem === "string" && saved.problem.trim().length > 0
        ? saved.problem
        : undefined;
    return { change: saved.change, ...(problem ? { problem } : {}) };
  }
  return { change: message.proposal };
}

/**
 * The wording of an apply refusal for the card: the database error's
 * own message -- naming the stale ruleset, say -- which the apply
 * call carries through for exactly this (#320), or a fixed sentence
 * when the failure carries none.
 */
function refusalText(error: unknown): string {
  const message = asRecord(error)?.message;
  if (typeof message === "string" && message.trim().length > 0) {
    return message;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return "The change couldn't be applied.";
}

/** The ruleset snapshot an applied proposal leaves behind (#321). */
export interface AppliedRulesetSnapshot {
  content: RulesetContent;
  settings: RulesetSettings;
  updatedAt: string;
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
 *
 * The header's model picker lists the models the server allows for
 * this ruleset (#316's `/builder/models`); the pick showing is the
 * creator's saved builder pick when the server still offers it, else
 * the first allowed model. Picking saves to their builder settings
 * (reverting with a failure shown when the save fails, as the GM
 * assistant panel does) and every message is sent with the pick
 * showing. When the model list cannot be loaded there is no picker
 * and the conversation works as before: the server's own answer to a
 * send carries any not-set-up or upstream failure.
 *
 * A reply carrying a proposal (#319) hosts its proposal card (#329,
 * ticket #321), computed against the ruleset snapshot the page read
 * (content, settings and the `updated_at` it computed from). Apply
 * runs the change module on that snapshot and calls the creator-only
 * apply function (#320) with the snapshot's `updated_at` and the
 * proposal's message id, so the change and the card's applied state
 * save together (decision #330); the page owns the snapshot, so a
 * successful apply hands the new one back through
 * `onRulesetApplied` and later cards compute against it. Dismiss
 * saves the dismissed state. Either way the card shows its saved
 * state at once. A refusal -- the change no longer applies, or the
 * ruleset changed meanwhile -- shows on the card and saves nothing,
 * leaving the proposal pending. A refused apply asks the page to
 * refresh its snapshot (`refreshRulesetSnapshot`), so the card's
 * retry runs against the ruleset as it now stands instead of
 * resending the stale `updated_at` the database just refused.
 * Because a card's state is the saved message's, it survives a
 * reload.
 */
export function BuilderConversationArea(props: {
  uid: string;
  rulesetId: string;
  /** The ruleset's current content, as the page read it. */
  rulesetContent: RulesetContent;
  /** The ruleset's current settings, beside the content. */
  rulesetSettings: RulesetSettings;
  /** The `updated_at` the content and settings were read at. */
  rulesetUpdatedAt: string;
  /** Called after an apply lands, with the snapshot it leaves. */
  onRulesetApplied?: (applied: AppliedRulesetSnapshot) => void;
  /**
   * Re-reads the ruleset row and hands the page's refreshed snapshot
   * back, or null when the refresh fails or cannot be trusted. Called
   * after a refused apply so a retry computes against current
   * content rather than the stale snapshot the database refused.
   */
  refreshRulesetSnapshot?: () => Promise<AppliedRulesetSnapshot | null>;
}) {
  const {
    uid,
    rulesetId,
    rulesetContent,
    rulesetSettings,
    rulesetUpdatedAt,
    onRulesetApplied,
    refreshRulesetSnapshot,
  } = props;
  const [conversations, setConversations] = useState<
    BuilderConversationWithId[]
  >([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<BuilderMessageWithId[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  // The latest refusal per proposal message, shown on its card while
  // it stays pending; cleared when an attempt lands.
  const [proposalProblems, setProposalProblems] = useState<
    Record<string, string>
  >({});
  // Proposals with an apply or dismiss in flight, so a second click
  // on the same card cannot start a duplicate attempt.
  const proposalBusyRef = useRef<Set<string>>(new Set());
  // The server's allowed models for this ruleset (null until loaded,
  // empty when the list failed or none are offered) and the creator's
  // saved pick (null until settings load or they save one).
  const [models, setModels] = useState<BuilderModelOption[] | null>(null);
  const [savedModel, setSavedModel] = useState<string | null>(null);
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
    let cancelled = false;
    Promise.all([
      fetchBuilderModels(rulesetId),
      // A settings read that fails counts as no saved pick (the GM
      // assistant panel's call): the picker then shows the first
      // allowed model rather than blocking the conversation.
      fetchBuilderSettings().catch(() => null),
    ])
      .then(([list, saved]) => {
        if (cancelled) {
          return;
        }
        setModels(Array.isArray(list.models) ? list.models : []);
        setSavedModel(saved?.model ?? null);
      })
      .catch((e) => {
        logError("BuilderConversationArea", e);
        if (!cancelled) {
          setModels([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rulesetId]);

  // The pick showing: the saved one while the server still offers
  // it, else the first allowed model (a stale saved pick never
  // reaches a request, because the showing pick is what is sent).
  const currentModel =
    models?.find((model) => model.id === savedModel)?.id ??
    models?.[0]?.id ??
    "";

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
          model: currentModel || undefined,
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
    [awaitSavedReply, currentModel, loadMessages]
  );

  const stream = useConversationStream({
    conversationId: selectedId,
    messages,
    streamReply,
    ensureConversation,
    toFailure: toBuilderFailure,
    estimateTokens: approximateTokensForChars,
  });

  // A landed outcome shows on the card at once, ahead of any
  // read-back: the saved state is already in the database (the apply
  // function wrote it in the same step, #330), so only the on-screen
  // copy moves.
  const showProposalState = (
    messageId: string,
    state: BuilderProposalState
  ): void => {
    applyMessages(
      messagesRef.current.map((message) =>
        message.id === messageId ? { ...message, proposalState: state } : message
      )
    );
  };

  const setProposalProblem = (messageId: string, problem: string): void => {
    setProposalProblems((previous) => ({ ...previous, [messageId]: problem }));
  };

  const clearProposalProblem = (messageId: string): void => {
    setProposalProblems((previous) => {
      if (!(messageId in previous)) {
        return previous;
      }
      const next = { ...previous };
      delete next[messageId];
      return next;
    });
  };

  // Applying runs the change module on the snapshot the cards were
  // computed against and calls the creator-only apply function with
  // that snapshot's updated_at and this message's id: the function
  // refuses a stale snapshot (the ruleset changed meanwhile) and
  // otherwise writes the content, records the change and marks the
  // proposal applied together. A refusal shows on the card and
  // saves nothing -- the proposal stays pending.
  const applyProposal = async (
    message: BuilderMessageWithId
  ): Promise<void> => {
    if (proposalBusyRef.current.has(message.id)) {
      return;
    }
    const saved = savedProposalOf(message);
    if (!saved) {
      return;
    }
    const change = saved.change as RulesetChange;
    const result = applyChange(
      { content: rulesetContent, settings: rulesetSettings },
      change,
      (changed) => dataswornPackageProblem(changed)
    );
    if ("refused" in result) {
      setProposalProblem(message.id, result.refused);
      return;
    }
    proposalBusyRef.current.add(message.id);
    try {
      const applied = await applyRulesetChange({
        rulesetId,
        content: result.content,
        settings: result.settings,
        change,
        before: result.before,
        after: result.after,
        expectedUpdatedAt: rulesetUpdatedAt,
        proposalMessageId: message.id,
      });
      onRulesetApplied?.({
        content: result.content,
        settings: result.settings,
        updatedAt: applied.updatedAt,
      });
      // The snapshot just moved, so every other card's refusal --
      // computed against the old one -- no longer describes the
      // ruleset; clear them all rather than leaving stale wording
      // on screen.
      setProposalProblems({});
      showProposalState(message.id, "applied");
    } catch (error) {
      const text = refusalText(error);
      // A refusal may mean the ruleset changed under this page (the
      // database refused this snapshot's updated_at). Refresh the
      // page-owned snapshot so a retry runs the change module and
      // the apply function against the ruleset as it now stands,
      // instead of resending the same stale timestamp forever. The
      // refresh is best-effort: a failed or unchanged refresh leaves
      // this refusal showing and the other cards' refusals alone.
      // When the snapshot moved, those other refusals were written
      // against the old one, so only this card's is kept.
      let refreshed: AppliedRulesetSnapshot | null = null;
      try {
        refreshed = (await refreshRulesetSnapshot?.()) ?? null;
      } catch {
        refreshed = null;
      }
      if (refreshed && refreshed.updatedAt !== rulesetUpdatedAt) {
        setProposalProblems({ [message.id]: text });
      } else {
        setProposalProblem(message.id, text);
      }
    } finally {
      proposalBusyRef.current.delete(message.id);
    }
  };

  // Dismissing only saves the state; the ruleset is untouched. A
  // failed save shows as the card's problem (the builder's fixed
  // failure wording with its reference, as elsewhere in this area)
  // and the proposal stays pending.
  const dismissProposal = async (
    message: BuilderMessageWithId
  ): Promise<void> => {
    if (proposalBusyRef.current.has(message.id)) {
      return;
    }
    proposalBusyRef.current.add(message.id);
    try {
      await saveBuilderProposalState({
        messageId: message.id,
        state: "dismissed",
      });
      clearProposalProblem(message.id);
      showProposalState(message.id, "dismissed");
    } catch (error) {
      const failure = toBuilderFailure(error);
      setProposalProblem(
        message.id,
        withReference(failure.message, failure.ref)
      );
    } finally {
      proposalBusyRef.current.delete(message.id);
    }
  };

  const renderMessageExtra = (
    message: BuilderMessageWithId
  ): ReactNode => {
    if (message.role !== "assistant" || message.proposalState === null) {
      return null;
    }
    const saved = savedProposalOf(message);
    if (!saved) {
      return null;
    }
    const pending = message.proposalState === "pending";
    const hostProblem = pending ? proposalProblems[message.id] : undefined;
    const problem = hostProblem ?? saved.problem;
    return (
      <ProposalCard
        change={saved.change}
        content={rulesetContent}
        settings={rulesetSettings}
        state={{
          status: message.proposalState,
          ...(problem ? { problem } : {}),
        }}
        onApply={pending ? () => void applyProposal(message) : undefined}
        onDismiss={
          pending ? () => void dismissProposal(message) : undefined
        }
      />
    );
  };

  // Picking a model shows it at once and saves it to the creator's
  // builder settings; a failed save puts the previous pick back and
  // shows the failure, so the pick showing is always one the server
  // was told about (the GM assistant panel's pattern).
  const pickModel = (id: string): void => {
    const previous = savedModel;
    stream.clearFailure();
    setSavedModel(id);
    saveBuilderSettings({ model: id }).catch((error: unknown) => {
      setSavedModel(previous);
      stream.setFailure(toBuilderFailure(error));
    });
  };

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
      <Stack
        direction={"row"}
        alignItems={"center"}
        spacing={1}
        sx={{ pb: 1 }}
      >
        <Typography variant={"h6"} component={"h2"} sx={{ flexGrow: 1 }}>
          Conversation
        </Typography>
        {models !== null && models.length > 0 && (
          <ConversationModelPicker
            models={models}
            value={currentModel}
            onChange={pickModel}
          />
        )}
      </Stack>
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
          renderMessageExtra={renderMessageExtra}
        />
      </Box>
    </Box>
  );
}
