import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Tooltip, Typography } from "@mui/material";
import ComposerIcon from "@mui/icons-material/Reply";
import {
  approximateTokensForChars,
  extractOutlineProposal,
  streamAssistantChat,
} from "api-calls/assistant/gmAssistantClient";
import {
  getAssistantImageUrl,
  removeAssistantImage as removeAssistantImageFile,
  uploadAssistantImage,
  validateAssistantImageFile,
} from "api-calls/assistant/assistantImages";
import {
  applyAssistantProposal,
  listenToCampaignProposals,
  proposalAlreadyApplied,
  proposalEventToDocument,
  saveAssistantProposalState,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import {
  applyAutoProposals,
  AUTO_APPLY_FAILED_MESSAGE,
  pendingAutoProposals,
} from "api-calls/assistant/autoApplyProposals";
import { shownReference } from "functions/errorReference";
import { listenToConversations } from "api-calls/assistant/listenToConversations";
import { listenToMessages } from "api-calls/assistant/listenToMessages";
import { createConversation } from "api-calls/assistant/createConversation";
import { deleteConversation } from "api-calls/assistant/deleteConversation";
import { toAssistantFailure, withReference } from "./assistantFailure";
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
// One source for how many images a message may carry (#413): the composer
// refuses the extras with a message before the server has to.
import { GM_ASSISTANT_MAX_MESSAGE_IMAGES } from "../../../../../../supabase/functions/gm-assistant/protocol";

/**
 * What the GM reads when a post draft cannot reach its channel's
 * composer: fixed generic text, plus the reference of the log line
 * (`shownReference`), never the failure's own wording — the same shape
 * auto-apply's refused cards use (#1232).
 */
const DRAFT_TO_COMPOSER_FAILED_MESSAGE =
  "The draft could not be sent to the composer.";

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
 * One image attached to the next message (#413): its thumbnail while the
 * upload runs, and the stored path once it lands, which the send carries.
 */
interface AssistantPendingImage {
  key: string;
  name: string;
  previewUrl: string;
  path: string | null;
  uploading?: boolean;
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
export function ConversationThread(props: {  campaignId: string;
  currentModel: string;
  endpointHost: string | null;
  onTokenEstimate?: (tokens: number) => void;
  /**
   * Whether the chat model takes tools (#410). False means the server
   * offers a text turn no tools — the v1 fallback — so a reply
   * streaming to one starts with the notice that this model can't look
   * things up or propose changes. Saved replies carry their own mark
   * (#977) and keep their own notice; this still answers for a reply
   * saved before that record existed.
   */
  chatModelTakesTools?: boolean;
  /**
   * Whether the vision model takes tools (#994): an image turn is
   * served by it, not the chat model, so its streaming reply starts
   * with the notice when this is false. Absent when no vision model is
   * picked (or the list never says), keeping the chat model's answer.
   */
  visionModelTakesTools?: boolean;
}) {
  const {
    campaignId,
    currentModel,
    endpointHost,
    onTokenEstimate,
    chatModelTakesTools = true,
    visionModelTakesTools,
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
  // Images attached to the next message (#413): each uploads to the GM's own
  // folder of the conversation at attach time, so sending is instant, and a
  // removed or unsent image is deleted with it.
  const [pendingImages, setPendingImages] = useState<AssistantPendingImage[]>(
    []
  );
  // Whether the send now streaming carried images (#994): captured at
  // send, so the streaming reply's no-tools notice follows the vision
  // model that serves an image turn even though the attachments are
  // handed over to the message at dispatch (#1231).
  const [streamCarriesImages, setStreamCarriesImages] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const cancelledImageKeys = useRef<Set<string>>(new Set());
  const pendingImagesRef = useRef<AssistantPendingImage[]>([]);
  pendingImagesRef.current = pendingImages;
  // The images the send now streaming carries (#1231): detached from
  // the composer when that send was dispatched, because the saved
  // message owns their stored files from then on. They wait here only
  // so a failed send can restore them for a retry; a panel closed
  // mid-stream leaves their files alone. Their previews are revoked
  // when the send settles ok or the panel closes, never their bytes.
  const handedOverImagesRef = useRef<AssistantPendingImage[]>([]);
  // The images a failed send restored to the composer (#1248): they are
  // pending again, but still candidates for ownership — if the saved
  // message that carries them arrives after the restore, they must
  // leave the composer again rather than be sent twice. A picture
  // dropped afterwards, even one storing to the same path (uploads
  // replace by name), is not in this batch and is never treated as
  // owned by an earlier saved message.
  const restoredImagesRef = useRef<AssistantPendingImage[]>([]);
  const { outlineId, text: outlineText } = useOutlineDocument(campaignId);

  useEffect(
    () => () => {
      // Closing the panel drops the message the GM never sent, and its
      // uploads with it (#413). Images a dispatched send already
      // carries are the saved message's (#1231): only their local
      // previews go here, never their stored files.
      for (const image of pendingImagesRef.current) {
        URL.revokeObjectURL(image.previewUrl);
        // An upload still in flight has no path yet: mark it cancelled
        // (as removeImage does), so the file it lands on is removed when
        // the upload finishes instead of being left orphaned (#1259).
        if (image.uploading) {
          cancelledImageKeys.current.add(image.key);
        } else if (image.path) {
          removeAssistantImageFile(image.path).catch(() => {});
        }
      }
      pendingImagesRef.current = [];
      for (const image of handedOverImagesRef.current) {
        URL.revokeObjectURL(image.previewUrl);
      }
      handedOverImagesRef.current = [];
      restoredImagesRef.current = [];
    },
    []
  );

  // A saved user message owns its pictures (#1231): when the messages
  // listener delivers one carrying a handed-over (or restored) image's
  // path, that image is the message's for good. A send that fails
  // after the server saved — context or upstream work after the save
  // can still fail — must not restore such an image for a "retry" that
  // would duplicate the message, nor may closing the panel delete it.
  // Ownership is by batch, not by path against the whole conversation:
  // only the pictures handed over for the in-flight send, and the ones
  // a failed send restored, can become owned this way. A picture
  // dropped afterwards stays in the composer whatever its file name,
  // even when an earlier saved message carries a picture storing to
  // the same path (#1248).
  useEffect(() => {
    const savedPaths = new Set(
      messages.flatMap((message) =>
        message.role === "user" ? (message.imagePaths ?? []) : []
      )
    );
    if (savedPaths.size === 0) {
      return;
    }
    const owned = (image: AssistantPendingImage): boolean =>
      image.path !== null && savedPaths.has(image.path);
    const handedOver = handedOverImagesRef.current;
    const ownedHandedOver = handedOver.filter(owned);
    if (ownedHandedOver.length > 0) {
      for (const image of ownedHandedOver) {
        URL.revokeObjectURL(image.previewUrl);
      }
      handedOverImagesRef.current = handedOver.filter(
        (image) => !owned(image)
      );
    }
    const ownedRestored = restoredImagesRef.current.filter(owned);
    if (ownedRestored.length > 0) {
      for (const image of ownedRestored) {
        URL.revokeObjectURL(image.previewUrl);
      }
      const ownedKeys = new Set(ownedRestored.map((image) => image.key));
      restoredImagesRef.current = restoredImagesRef.current.filter(
        (image) => !ownedKeys.has(image.key)
      );
      setPendingImages((current) =>
        current.filter((image) => !ownedKeys.has(image.key))
      );
    }
  }, [messages]);

  const openChannelId = useStore((store) => store.chat.openChannelId);
  const setDraft = useStore((store) => store.chat.setDraft);
  const setOpenChannelId = useStore((store) => store.chat.setOpenChannelId);
  const uid = useStore((store) => store.auth.uid);

  /**
   * The conversation a message lands in, created and opened when the GM
   * has not started one: an image attaches to it at once, so the upload's
   * folder names the conversation it will belong to (#413).
   *
   * One conversation for a whole drop (#990): several images dropped
   * before the GM has a conversation all attach to the same one, in the
   * order they were dropped, because the send then names one conversation
   * — and the server refuses images from any other folder. The creation in
   * flight is shared, so a second image in the same drop waits for it
   * instead of starting a conversation of its own.
   */
  const creatingConversation = useRef<Promise<string> | null>(null);
  useEffect(() => {
    // Once the opened conversation is in the state, every later attach reads
    // it from there; holding the promise past that would attach to a
    // conversation the GM has since left.
    creatingConversation.current = null;
  }, [selectedId]);
  const ensureConversationId = async (): Promise<string> => {
    if (selectedId) {
      return selectedId;
    }
    if (!creatingConversation.current) {
      const created = createConversation({ campaignId }).then((id) => {
        setSelectedId(id);
        return id;
      });
      creatingConversation.current = created;
      created.catch(() => {
        // A creation that failed starts nothing: the next attach tries again.
        if (creatingConversation.current === created) {
          creatingConversation.current = null;
        }
      });
    }
    return creatingConversation.current;
  };

  /**
   * Hands the dispatched send's images over to its message (#1231):
   * detaches them from the composer at dispatch, because the server
   * saves the user message with them before streaming. They are kept
   * aside (previews still live) only so a failed send restores them
   * for a retry; while they are handed over, closing the panel
   * deletes none of their files. Images attached during the stream
   * for the next message are untouched.
   */
  const detachSentImages = (imagePaths: readonly string[]): void => {
    if (imagePaths.length === 0) {
      return;
    }
    const sent = pendingImagesRef.current.filter(
      (image) => image.path !== null && imagePaths.includes(image.path)
    );
    if (sent.length === 0) {
      return;
    }
    handedOverImagesRef.current = sent;
    const sentKeys = new Set(sent.map((image) => image.key));
    // They now ride on the handed-over batch, not the restored one.
    restoredImagesRef.current = restoredImagesRef.current.filter(
      (image) => !sentKeys.has(image.key)
    );
    setPendingImages((current) =>
      current.filter((image) => !sentKeys.has(image.key))
    );
  };

  /**
   * Releases the handed-over images once the send settled ok (#413,
   * #1231): the message owns their stored files, so only the local
   * previews go, never the bytes.
   */
  const releaseSentImages = (): void => {
    for (const image of handedOverImagesRef.current) {
      URL.revokeObjectURL(image.previewUrl);
    }
    handedOverImagesRef.current = [];
  };

  /**
   * Gives a failed send's images back to the composer (#1231): no
   * saved message owns them, so they stay for a retry — thumbnails
   * ahead of anything attached meanwhile — and the panel's close
   * cleanup deletes them again if they are never sent.
   */
  const restoreSentImages = (): void => {
    const restored = handedOverImagesRef.current;
    handedOverImagesRef.current = [];
    if (restored.length === 0) {
      return;
    }
    // Restored pictures stay ownership candidates (#1248): a saved
    // message carrying one that arrives after this restore still
    // takes it out of the composer, while a picture attached
    // afterwards is never taken out by an earlier saved message.
    const toRestore = restored.filter(
      (image) =>
        !pendingImagesRef.current.some((entry) => entry.key === image.key)
    );
    restoredImagesRef.current = toRestore;
    setPendingImages((current) => [
      ...toRestore.filter(
        (image) => !current.some((entry) => entry.key === image.key)
      ),
      ...current,
    ]);
  };

  /**
   * Attaches the dropped or picked files to the next message (#413). Files
   * outside the chat image types or over its cap are refused with a
   * message; an accepted image uploads at once into the GM's own folder of
   * the conversation, and shows its thumbnail meanwhile.
   */
  const attachImages = (files: File[]): void => {
    if (files.length === 0) {
      return;
    }
    setImageError(null);
    // The server refuses more images than a message may carry, so the
    // composer refuses them first, with the number named.
    const room = Math.max(
      GM_ASSISTANT_MAX_MESSAGE_IMAGES - pendingImagesRef.current.length,
      0
    );
    const accepted = files.slice(0, room);
    if (accepted.length < files.length) {
      setImageError(
        `A message can carry up to ${GM_ASSISTANT_MAX_MESSAGE_IMAGES} images.`
      );
    }
    for (const file of accepted) {
      const refusal = validateAssistantImageFile(file);
      if (refusal) {
        setImageError(refusal);
        continue;
      }
      const key = crypto.randomUUID();
      const previewUrl = URL.createObjectURL(file);
      setPendingImages((current) => [
        ...current,
        { key, name: file.name, previewUrl, path: null, uploading: true },
      ]);
      const settle = (
        update: (image: AssistantPendingImage) => AssistantPendingImage
      ): void =>
        setPendingImages((current) =>
          current.map((image) => (image.key === key ? update(image) : image))
        );
      void (async () => {
        try {
          const conversationId = await ensureConversationId();
          const path = await uploadAssistantImage(uid, conversationId, file);
          if (cancelledImageKeys.current.has(key)) {
            cancelledImageKeys.current.delete(key);
            removeAssistantImageFile(path).catch(() => {});
            return;
          }
          settle((image) => ({ ...image, path, uploading: false }));
        } catch {
          cancelledImageKeys.current.delete(key);
          URL.revokeObjectURL(previewUrl);
          setPendingImages((current) =>
            current.filter((image) => image.key !== key)
          );
          // Size and type only: never the image's content or its name.
          setImageError("Could not attach that image. Try again.");
        }
      })();
    }
  };

  /** Removes an attachment before sending, discarding its upload. */
  const removeImage = (key: string): void => {
    const image = pendingImagesRef.current.find((entry) => entry.key === key);
    if (!image) {
      return;
    }
    if (image.uploading) {
      cancelledImageKeys.current.add(key);
    } else if (image.path) {
      removeAssistantImageFile(image.path).catch(() => {});
    }
    URL.revokeObjectURL(image.previewUrl);
    restoredImagesRef.current = restoredImagesRef.current.filter(
      (entry) => entry.key !== key
    );
    setPendingImages((current) => current.filter((entry) => entry.key !== key));
  };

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

  // Proposals are followed campaign-wide (#980), not only for the
  // selected conversation: the auto-apply scan below then applies a
  // marked proposal in a conversation the GM is not looking at, and
  // opening that conversation finds its card already applied instead
  // of a pending card for an item that exists. The thread renders by
  // message id, so the other conversations' entries sit beside the
  // selected one's without showing.
  useEffect(() => {
    if (!campaignId) {
      return;
    }
    return listenToCampaignProposals(
      campaignId,
      {
        onProposals: (list) => setProposals(groupByMessage(list)),
        onLoaded: () => {},
      },
      () => {}
    );
  }, [campaignId]);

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
    streamReply: ({ conversationId, message, imagePaths, signal, onChunk }) =>
      streamAssistantChat({
        conversationId,
        message,
        imagePaths,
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
    ensureConversation: ensureConversationId,
    // The images the next message carries (#413).
    attachedImages: () =>
      pendingImages.flatMap((image) => (image.path ? [image.path] : [])),
    toFailure: toAssistantFailure,
    estimateTokens: approximateTokensForChars,
    onTokenEstimate,
    onSendStarted: ({ imagePaths }) => {
      // The dispatched send owns its images from now on (#1231).
      detachSentImages(imagePaths);
    },
    onSendSettled: ({ ok }) => {
      setRevisionMode(false);
      // A sent message owns its images; a failed send gets them back,
      // so the GM can retry with the same pictures.
      if (ok) {
        releaseSentImages();
      } else {
        restoreSentImages();
      }
    },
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
   * no resolved channel shows fixed failure text plus a reference and
   * stays pending.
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
      // Sent only while still pending (#1259): a Dismiss saved first in
      // another tab refuses this save, and the composer is prefilled
      // only after the save succeeds — the catch below shows the fixed
      // failure text on the card instead.
      await saveAssistantProposalState({
        proposalId: proposal.id,
        state: "sent",
        expectedState: "pending",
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
            withReference(
              DRAFT_TO_COMPOSER_FAILED_MESSAGE,
              shownReference(error)
            )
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
      if (proposalAlreadyApplied(error)) {
        // Another tab applied it first (#980): this card settles on the
        // applied state the listener is bringing, not on a problem.
        setProposals((current) =>
          upsertProposal(current, { ...proposal, state: "applied", problem: null })
        );
      } else {
        setProposalProblems(
          (current) =>
            new Map(current).set(
              proposal.id,
              withReference(
                AUTO_APPLY_FAILED_MESSAGE,
                shownReference(error)
              )
            )
        );
      }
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

  // The words a reply from a model offered no tools starts with
  // (#410), unchanged (#977): a saved reply carries it, or carries
  // null, from the mark the server saved beside it — the model that
  // wrote it, not the model chosen now. The reply streaming now
  // follows the model serving this send (#994): the vision model when
  // the send carried images, the chat model otherwise. Captured at
  // send, it holds while the reply streams. The two answers travel
  // apart (#1239): the chat model's answers for a saved reply with no
  // mark of its own, the serving model's for the streaming reply, so
  // an image turn's notice never flickers onto that old reply while
  // it streams.
  const NO_TOOLS_NOTICE =
    "This model can't look things up or propose changes.";
  const streamingModelTakesTools =
    stream.streamingText !== null && streamCarriesImages
      ? (visionModelTakesTools ?? chatModelTakesTools)
      : chatModelTakesTools;
  const threadMessages: Array<
    AssistantMessageWithId & { assistantReplyNotice?: string | null }
  > = messages.map((message) =>
    message.role === "assistant" &&
    typeof message.modelTakesTools === "boolean"
      ? {
          ...message,
          assistantReplyNotice: message.modelTakesTools
            ? null
            : NO_TOOLS_NOTICE,
        }
      : message
  );

  return (
    <SharedConversationThread
      conversations={conversations}
      selectedId={selectedId}
      onSelectConversation={setSelectedId}
      onNewConversation={() => void startConversation()}
      onDeleteConversation={() => void removeConversation()}
      messages={threadMessages}
      input={stream.input}
      onInputChange={stream.setInput}
      streamingText={stream.streamingText}
      failure={stream.failure}
      onDismissFailure={stream.clearFailure}
      onSend={() => {
        // The images this send carries decide which model serves it
        // (#994), exactly the paths the stream hook attaches below.
        setStreamCarriesImages(
          pendingImages.some((image) => image.path)
        );
        void stream.send();
      }}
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
        chatModelTakesTools ? undefined : NO_TOOLS_NOTICE
      }
      streamingAssistantReplyNotice={
        streamingModelTakesTools ? null : NO_TOOLS_NOTICE
      }
      images={{
        pending: pendingImages,
        error: imageError,
        onAttach: attachImages,
        onRemove: removeImage,
        onDismissError: () => setImageError(null),
        attachLabel: "Attach images",
      }}
      messageImages={{ loadUrl: getAssistantImageUrl }}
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
