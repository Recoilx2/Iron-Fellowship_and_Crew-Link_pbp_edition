import {
  Alert,
  Box,
  Button,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  Typography,
} from "@mui/material";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  approximateTokensForChars,
  BuilderRequestError,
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
import type {
  BuilderConversationWithId,
  BuilderMessageWithId,
  BuilderProposalState,
  BuilderTarget,
} from "api-calls/builder/_builder.type";
import type {
  RulesetContent,
  RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import { ProposalCard } from "./ProposalCard";
import {
  useProposalActions,
  savedProposalOf,
  type AppliedRulesetSnapshot,
} from "./useProposalActions";
import { PlaysetProposalCard } from "pages/Playsets/PlaysetBuilderPage/PlaysetProposalCard";
import {
  effectivePlaysetProposalOf,
  usePlaysetProposalActions,
} from "pages/Playsets/PlaysetBuilderPage/usePlaysetProposalActions";

export type { AppliedRulesetSnapshot };
import { ConversationModelPicker } from "components/shared/Conversation/ConversationModelPicker";
import { ConversationThread } from "components/shared/Conversation/ConversationThread";
import {
  useConversationStream,
  type ConversationStreamReply,
} from "components/shared/Conversation/useConversationStream";
import { logError } from "functions/errorReference";
import { toBuilderFailure } from "./builderFailure";
import { constructRulesetPath } from "pages/Rulesets/routes";
import { constructPlaysetPath } from "pages/Playsets/routes";
import { Link } from "react-router-dom";
import { useIsMobile } from "hooks/useIsMobile";
import type { BuilderPanelId } from "./BuilderPageFrame";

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

/**
 * One reply carrying several proposals is saved once per proposal, each
 * row with the reply's text (#319, #591): consecutive identical assistant
 * rows are that one reply — the same rule the server's history read
 * applies — so the screen shows the text once, with every proposal's
 * card under it. Grouping is display-only: the raw rows stay the state
 * the read-back, polling and per-proposal apply/dismiss key off.
 */
function groupIdenticalAssistantReplies(
  messages: BuilderMessageWithId[]
): { message: BuilderMessageWithId; members: BuilderMessageWithId[] }[] {
  const groups: {
    message: BuilderMessageWithId;
    members: BuilderMessageWithId[];
  }[] = [];
  for (const message of messages) {
    const last = groups[groups.length - 1];
    if (
      message.role === "assistant" &&
      last?.message.role === "assistant" &&
      last.message.content === message.content
    ) {
      last.members.push(message);
    } else {
      groups.push({ message, members: [message] });
    }
  }
  return groups;
}

// A sent message does not move its conversation's updated_at (only an
// update of the conversation row does), so the stored list stays in
// creation order: the conversation just used is not the first row.
// Remembering the open conversation per target reopens the one the
// creator last used; storage failures just fall back to the first row.
// A ruleset keeps its pre-target key (`builderLastConversation-<id>`),
// so a remembered ruleset conversation still reopens after #376.
function lastConversationStorageKey(target: BuilderTarget): string {
  return "rulesetId" in target
    ? `builderLastConversation-${target.rulesetId}`
    : `builderLastConversation-playset-${target.playsetId}`;
}

function readLastConversationId(target: BuilderTarget): string | null {
  try {
    return localStorage.getItem(lastConversationStorageKey(target));
  } catch {
    return null;
  }
}

function rememberLastConversationId(
  target: BuilderTarget,
  id: string | null
): void {
  try {
    if (id) {
      localStorage.setItem(lastConversationStorageKey(target), id);
    } else {
      localStorage.removeItem(lastConversationStorageKey(target));
    }
  } catch {
    return;
  }
}

/**
 * The builder page's conversation area (ticket #317; target #376): the
 * shared conversation thread (#313) wired to the builder server's chat
 * route (`/builder/chat`, #316) for one target -- a ruleset or a
 * playset (decision #359). Opening the page lists this creator's
 * conversations on the target and opens the one last used
 * here (else the first listed) with its saved messages; sending
 * starts a conversation when none is open, streams the reply in with
 * Stop, and reads the saved copy back
 * once the stream settles, so a stopped reply keeps the part received
 * and a reload shows the whole conversation. There is no realtime
 * broadcast for builder rows (unlike the GM assistant's campaign
 * topics), so the read-back is the delivery path here.
 *
 * The header's model picker lists the models the server allows for
 * this target (#316's `/builder/models`); the pick showing is the
 * creator's saved builder pick when the server still offers it, else
 * the first allowed model. Picking saves to their builder settings
 * (reverting with a failure shown when the save fails, as the GM
 * assistant panel does) and every message is sent with the pick
 * showing. When the model list cannot be loaded there is no picker.
 * A not-set-up refusal (#732) shows the notice at once with a link to
 * editing the target by hand and disables the composer, and is that
 * expected state, so it is not logged as a failure (#610); any other
 * model-list failure keeps today's empty list with no notice and
 * still logs. A failed send keeps its typed text in the box beside
 * the generic failure, so Send again retries it (#732).
 *
 * A reply carrying a proposal (#319) hosts its proposal card: on a
 * playset target the playset card (#379), on a ruleset target the
 * card of #329 (ticket #321), computed against the ruleset snapshot the page read
 * (content, settings and the `updated_at` it computed from). Apply
 * runs the change module on that snapshot and calls the creator-only
 * apply function (#320) with the snapshot's `updated_at` and the
 * proposal's message id, so the change and the card's applied state
 * save together (decision #330); the page owns the snapshot, so a
 * successful apply hands the new one back through
 * `onRulesetApplied` and later cards compute against it. On a
 * playset target, Apply instead converts the proposal's Markdown
 * notes to Yjs note content and calls the playset apply function
 * (#379), which writes the item and the applied state together.
 * Dismiss saves the dismissed state. Either way the card shows its saved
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
  /** The one target this area serves: a ruleset or a playset (#376). */
  target: BuilderTarget;
  /**
   * The ruleset's current content, as the page read it. Ruleset
   * targets only: a playset target's cards (#379) need no snapshot,
   * so it passes none.
   */
  rulesetContent?: RulesetContent;
  /** The ruleset's current settings, beside the content. */
  rulesetSettings?: RulesetSettings;
  /** The `updated_at` the content and settings were read at. */
  rulesetUpdatedAt?: string;
  /** Called after an apply lands, with the snapshot it leaves. */
  onRulesetApplied?: (applied: AppliedRulesetSnapshot) => void;
  /**
   * Called after a playset proposal applies (#752), so the page can
   * re-read what the adventure holds for its contents panel.
   */
  onPlaysetApplied?: () => void;
  /**
   * Re-reads the ruleset row and hands the page's refreshed snapshot
   * back, or null when the refresh fails or cannot be trusted. Called
   * after a refused apply so a retry computes against current
   * content rather than the stale snapshot the database refused.
   */
  refreshRulesetSnapshot?: () => Promise<AppliedRulesetSnapshot | null>;
  /**
   * The documents ticked on the page (#326): sent with every chat
   * request from here, never saved on the conversation.
   */
  documentIds?: string[];
  /**
   * The phone tab showing (#776) in the builder page frame. On a
   * phone, "earlier" shows this area's earlier-conversations
   * list in place of the thread; anything else (and every wider
   * screen) shows the thread as today.
   */
  phonePanel?: BuilderPanelId;
  /**
   * Called when an earlier conversation is pressed in the phone
   * list (#776), so the page can bring the Conversation tab --
   * and this area's thread, now showing the pressed
   * conversation -- back into view.
   */
  onOpenConversationPanel?: () => void;
}) {
  const {
    uid,
    target,
    rulesetContent,
    rulesetSettings,
    rulesetUpdatedAt,
    onRulesetApplied,
    onPlaysetApplied,
    refreshRulesetSnapshot,
    documentIds,
    phonePanel,
    onOpenConversationPanel,
  } = props;
  const isMobile = useIsMobile();
  // The phone's Earlier conversations tab (#776): the list this
  // area builds from the conversations it already loads, in place
  // of the thread. Both stay mounted, so typed text survives.
  const showEarlierConversations = isMobile && phonePanel === "earlier";
  // The target's kind and id as primitives, so the effects below key
  // off the target itself rather than a fresh object each render.
  const rulesetId = "rulesetId" in target ? target.rulesetId : undefined;
  const playsetId = "playsetId" in target ? target.playsetId : undefined;
  const targetKind = rulesetId !== undefined ? "ruleset" : "playset";
  const targetForCalls = useMemo<BuilderTarget>(
    () =>
      rulesetId !== undefined
        ? { rulesetId }
        : { playsetId: playsetId ?? "" },
    [rulesetId, playsetId]
  );
  const [conversations, setConversations] = useState<
    BuilderConversationWithId[]
  >([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<BuilderMessageWithId[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  // The server's allowed models for this target (null until loaded,
  // empty when the list failed or none are offered) and the creator's
  // saved pick (null until settings load or they save one).
  const [models, setModels] = useState<BuilderModelOption[] | null>(null);
  const [savedModel, setSavedModel] = useState<string | null>(null);
  // True only when the model list fetch itself reported NOT_SET_UP
  // (#732): the notice shows at once and the composer is disabled.
  // Any other fetch failure leaves it false, as today.
  const [notSetUp, setNotSetUp] = useState(false);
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
      rememberLastConversationId(targetForCalls, id);
    },
    [targetForCalls]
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
    listBuilderConversations(targetForCalls)
      .then((list) => {
        if (cancelled) {
          return;
        }
        setLoadFailed(false);
        setConversations(list);
        const remembered = readLastConversationId(targetForCalls);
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
  }, [targetForCalls, selectConversation]);

  useEffect(() => {
    let cancelled = false;
    // A new target starts unsettled: any notice from the previous
    // target drops at once, not when this fetch lands (#732 review).
    setNotSetUp(false);
    Promise.all([
      fetchBuilderModels(targetForCalls),
      // A settings read that fails counts as no saved pick (the GM
      // assistant panel's call): the picker then shows the first
      // allowed model rather than blocking the conversation.
      // The pick reads naming a playset target, and unnamed for a
      // ruleset target -- the shared pick (#487), so it still shows
      // on every ruleset the creator builds.
      fetchBuilderSettings(
        targetKind === "playset" ? targetForCalls : undefined
      ).catch(() => null),
    ])
      .then(([list, saved]) => {
        if (cancelled) {
          return;
        }
        setNotSetUp(false);
        setModels(Array.isArray(list.models) ? list.models : []);
        setSavedModel(saved?.model ?? null);
      })
      .catch((e) => {
        // NOT_SET_UP is the expected state when the operator has not
        // configured a model server (#610): no picker shows, the
        // notice shows at once (#732) and the composer is disabled,
        // so it is not logged as a failure here. Every other failure
        // keeps logging and keeps today's empty list with no notice.
        const notSetUpNow =
          e instanceof BuilderRequestError && e.code === "NOT_SET_UP";
        if (!notSetUpNow) {
          logError("BuilderConversationArea", e);
        }
        if (!cancelled) {
          setNotSetUp(notSetUpNow);
          setModels([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [targetForCalls, targetKind]);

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
    const created = await createBuilderConversation(targetForCalls);
    const now = new Date().toISOString();
    setConversations((previous) => [
      {
        id: created,
        rulesetId: rulesetId ?? null,
        playsetId: playsetId ?? null,
        ownerId: uid,
        title: "New conversation",
        createdAt: now,
        updatedAt: now,
      },
      ...previous,
    ]);
    selectConversation(created);
    return created;
  }, [targetForCalls, rulesetId, playsetId, selectConversation, uid]);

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
              editedProposal: null,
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
          targetKind,
          model: currentModel || undefined,
          // The ticked documents and images (#326, #382): sent with
          // every message for either target — documents bound the
          // read_document tool, images ride the message itself.
          documentIds,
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
    [awaitSavedReply, currentModel, documentIds, loadMessages, targetKind]
  );

  const stream = useConversationStream({
    conversationId: selectedId,
    messages,
    streamReply,
    ensureConversation,
    toFailure: toBuilderFailure,
    estimateTokens: approximateTokensForChars,
    // A failed send keeps its typed text here, so Send again retries
    // it (#732); the GM assistant's stream leaves this unset.
    keepInputOnFailure: true,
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

  // A saved edit shows on its card at once, ahead of any read-back:
  // the edited version is already in the database (#381), so only
  // the on-screen copy moves, as with a landed state above.
  const showEditedProposal = (messageId: string, editedProposal: unknown): void => {
    applyMessages(
      messagesRef.current.map((message) =>
        message.id === messageId ? { ...message, editedProposal } : message
      )
    );
  };

  // The proposal-card actions (#321): apply/dismiss, their refusals
  // and the snapshot refresh on a refused apply live in their own
  // hook; this area only hosts the cards and shows landed outcomes.
  // A playset target passes no snapshot: the hook still runs (hooks
  // cannot be conditional) but the ruleset actions never run on it,
  // because the playset target hosts its own cards (#379) through
  // `usePlaysetProposalActions` below.
  const { proposalProblems, applyProposal, dismissProposal } =
    useProposalActions({
      rulesetId: rulesetId ?? "",
      rulesetContent: rulesetContent ?? {},
      rulesetSettings: rulesetSettings ?? {},
      rulesetUpdatedAt: rulesetUpdatedAt ?? "",
      onRulesetApplied,
      refreshRulesetSnapshot,
      showProposalState,
    });

  // The playset proposal-card actions (#379): Apply converts the
  // proposal's Markdown notes to Yjs note content and calls the
  // creator-only apply function, so the item and the card's applied
  // state save together; Dismiss saves the dismissed state. A
  // refusal shows on the card while the proposal stays pending.
  const {
    proposalProblems: playsetProposalProblems,
    applyProposal: applyPlaysetProposalAction,
    dismissProposal: dismissPlaysetProposal,
    saveEditedProposal: savePlaysetProposalEdit,
  } = usePlaysetProposalActions({
    showProposalState,
    showEditedProposal,
    uid,
    playsetId,
    onApplied: onPlaysetApplied,
  });

  const replyGroups = groupIdenticalAssistantReplies(messages);
  const displayedMessages = replyGroups.map((group) => group.message);
  const groupMembersByMessageId = new Map(
    replyGroups.map((group) => [group.message.id, group.members])
  );

  const renderProposalCard = (
    message: BuilderMessageWithId
  ): ReactNode => {
    if (message.role !== "assistant" || message.proposalState === null) {
      return null;
    }
    const pending = message.proposalState === "pending";
    if (targetKind === "playset") {
      // The playset target's cards (#379): one per NPC, location or
      // lore proposal, bound to its own message row like the
      // ruleset cards (#321), so the saved state survives a reload.
      // The card shows the creator's edited version when one is
      // saved (#381), and Edit is offered only while pending.
      const effective = effectivePlaysetProposalOf(message);
      if (!effective) {
        return null;
      }
      const hostProblem = pending
        ? playsetProposalProblems[message.id]
        : undefined;
      const problem = hostProblem ?? effective.problem;
      return (
        <PlaysetProposalCard
          proposal={effective.change}
          state={{
            status: message.proposalState,
            ...(problem ? { problem } : {}),
          }}
          onApply={
            pending
              ? () => void applyPlaysetProposalAction(message)
              : undefined
          }
          onDismiss={
            pending
              ? () => void dismissPlaysetProposal(message)
              : undefined
          }
          onEdit={
            pending
              ? (edited) => savePlaysetProposalEdit(message, edited)
              : undefined
          }
          uid={uid}
          playsetId={playsetId}
        />
      );
    }
    const saved = savedProposalOf(message);
    if (!saved) {
      return null;
    }
    const hostProblem = pending ? proposalProblems[message.id] : undefined;
    const problem = hostProblem ?? saved.problem;
    return (
      <ProposalCard
        change={saved.change}
        before={saved.before}
        content={rulesetContent ?? {}}
        settings={rulesetSettings ?? {}}
        rulesetId={rulesetId}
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

  // A grouped reply shows every member's card under its one bubble,
  // each card still bound to its own row (#591).
  const renderMessageExtra = (
    message: BuilderMessageWithId
  ): ReactNode => {
    const members = groupMembersByMessageId.get(message.id) ?? [message];
    if (members.length === 1) {
      return renderProposalCard(message);
    }
    return (
      <Stack spacing={1} sx={{ mt: 1 }}>
        {members.map((member) => (
          <Box key={member.id}>{renderProposalCard(member)}</Box>
        ))}
      </Stack>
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
    // Saved naming a playset target; unnamed for a ruleset target,
    // the shared pick (#487), as the read above.
    saveBuilderSettings({
      model: id,
      ...(targetKind === "playset" ? { target: targetForCalls } : {}),
    }).catch(
      (error: unknown) => {
        setSavedModel(previous);
        stream.setFailure(toBuilderFailure(error));
      }
    );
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
        // Shorter on a phone (#776) by the tab row's height, so
        // the message box and Send stay in view on load.
        height: { xs: "min(720px, calc(72vh - 88px))", sm: "min(720px, 72vh)" },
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
      {notSetUp && (
        <Alert
          severity={"warning"}
          sx={{ mb: 1 }}
          action={
            <Button
              component={Link}
              to={
                targetKind === "playset"
                  ? constructPlaysetPath(playsetId ?? "")
                  : constructRulesetPath(rulesetId ?? "")
              }
              size={"small"}
              color={"inherit"}
            >
              {targetKind === "playset"
                ? "Edit the adventure by hand"
                : "Edit the ruleset by hand"}
            </Button>
          }
        >
          {"The builder isn't set up on this server"}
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
        <Box
          sx={{
            display: showEarlierConversations ? "none" : "flex",
            flexDirection: "column",
            flexGrow: 1,
            minHeight: 0,
          }}
        >
          <ConversationThread
            conversations={conversations}
          selectedId={selectedId}
          onSelectConversation={selectConversation}
          onNewConversation={() => void startConversation()}
          onDeleteConversation={() => void removeConversation()}
          messages={displayedMessages}
          input={stream.input}
          onInputChange={stream.setInput}
          streamingText={stream.streamingText}
          failure={stream.failure}
          onDismissFailure={stream.clearFailure}
          onSend={() => void stream.send()}
          onStop={stream.stop}
          composerDisabled={notSetUp}
          sendLabel={"Send to builder"}
          inputPlaceholder={"Ask the builder…"}
          noConversationMessage={
            targetKind === "playset"
              ? "Start a new conversation to talk through this adventure."
              : "Start a new conversation to talk through this ruleset."
          }
          emptyConversationMessage={
            targetKind === "playset"
              ? "Ask the builder about this adventure to get started."
              : "Ask the builder about this ruleset to get started."
          }
          renderMessageExtra={renderMessageExtra}
            emptyHistoryText={"No earlier conversations yet"}
          />
        </Box>
        <Box
          aria-label={"Earlier conversations"}
          sx={{
            display: showEarlierConversations ? "flex" : "none",
            flexDirection: "column",
            flexGrow: 1,
            minHeight: 0,
            overflowY: "auto",
          }}
        >
          {conversations.length === 0 ? (
            <Typography sx={{ p: 2 }}>
              {"No earlier conversations yet"}
            </Typography>
          ) : (
            <List disablePadding>
              {conversations.map((entry) => (
                <ListItemButton
                  key={entry.id}
                  selected={entry.id === selectedId}
                  onClick={() => {
                    selectConversation(entry.id);
                    stream.clearFailure();
                    onOpenConversationPanel?.();
                  }}
                  sx={{ minHeight: 44 }}
                >
                  <ListItemText
                    primary={entry.title}
                    sx={{ overflowWrap: "anywhere" }}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
        </Box>
      </Box>
    </Box>
  );
}
