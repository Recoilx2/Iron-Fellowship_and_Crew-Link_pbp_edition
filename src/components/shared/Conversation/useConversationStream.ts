import { useEffect, useRef, useState } from "react";
import type { ConversationFailure } from "./conversationFailure";

/**
 * One streaming reply: sends a message in a conversation and reports
 * each chunk as it arrives. The finished reply reaches the message
 * list through the caller's own listener, exactly as it did in the GM
 * assistant thread this hook was split out of (ticket #313).
 */
export type ConversationStreamReply = (args: {
  conversationId: string;
  message: string;
  /**
   * The images attached to this send (#413), as stored paths; empty when
   * the surface takes none. A message may be images only, so the text can
   * be empty beside them.
   */
  imagePaths: string[];
  signal: AbortSignal;
  onChunk: (chunk: string) => void;
}) => Promise<unknown>;

/**
 * The send/stream state of one conversation thread, outside any
 * campaign: the composer text, the reply streaming in, Stop, and the
 * failure to show when sending fails. The caller supplies where
 * conversations live (`ensureConversation` when none is open yet), how
 * a reply streams in (`streamReply`, bound to an endpoint), and how a
 * failure reads (`toFailure`).
 */
export function useConversationStream(args: {
  conversationId: string | null;
  /** The open conversation's messages, for the token estimate. */
  messages: ReadonlyArray<{ content: string }>;
  streamReply: ConversationStreamReply;
  /** Creates and opens a conversation when a send has none yet. */
  ensureConversation?: () => Promise<string>;
  toFailure: (error: unknown) => ConversationFailure;
  /** The caller's character-to-token estimate, so its size bar and its
   * server agree on the formula. */
  estimateTokens: (chars: number) => number;
  onTokenEstimate?: (tokens: number) => void;
  /**
   * Reads the images attached to the next send (#413): its stored paths,
   * empty when the surface takes none. A send with images needs no text.
   */
  attachedImages?: () => readonly string[];
  /** Runs when a send settles, streamed or failed (never when creating
   * the conversation itself failed). `ok` is false when the send failed,
   * so a surface keeps the attachments it may retry. */
  onSendSettled?: (outcome: { ok: boolean }) => void;
  /**
   * When true, a failed send leaves the typed text in the box so Send
   * again retries it (#732); off by default, a failed send clears the
   * box as before. A successful send still clears it.
   */
  keepInputOnFailure?: boolean;
  /**
   * Runs when a send is dispatched to the stream, with the image paths
   * it captured (#1231): from that moment the send, not the composer,
   * owns those attachments, so a surface hands them over here rather
   * than at settle — a panel closed mid-stream must never delete a
   * sent message's files. A failed settle (`onSendSettled` with
   * `ok: false`) is where handed-over attachments come back for a
   * retry. Never runs when creating the conversation itself failed.
   */
  onSendStarted?: (outcome: { imagePaths: string[] }) => void;
}) {
  const {
    conversationId,
    messages,
    streamReply,
    ensureConversation,
    toFailure,
    estimateTokens,
    onTokenEstimate,
    attachedImages,
    onSendSettled,
    keepInputOnFailure = false,
    onSendStarted,
  } = args;
  const [input, setInput] = useState("");
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [failure, setFailure] = useState<ConversationFailure | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // The size bar counts the open conversation beside its endpoint's
  // overhead, with the caller's character-to-token estimate.
  useEffect(() => {
    if (!onTokenEstimate) return;
    const chars =
      messages.reduce((sum, message) => sum + message.content.length, 0) +
      (streamingText?.length ?? 0);
    onTokenEstimate(estimateTokens(chars));
  }, [messages, streamingText, onTokenEstimate, estimateTokens]);

  const send = async (): Promise<void> => {
    const trimmed = input.trim();
    const imagePaths = [...(attachedImages?.() ?? [])];
    // A message needs text, images, or both.
    if (
      (trimmed.length === 0 && imagePaths.length === 0) ||
      streamingText !== null
    ) {
      return;
    }
    let targetId = conversationId;
    if (!targetId) {
      if (!ensureConversation) {
        return;
      }
      setFailure(null);
      try {
        targetId = await ensureConversation();
      } catch (error) {
        setFailure(toFailure(error));
        return;
      }
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setStreamingText("");
    setFailure(null);
    // Clearing up front is today's behaviour; with the text kept on
    // failure it stays until the send settles, so a failure leaves it
    // there to retry and a success clears it (unless the creator typed
    // something new while the reply streamed).
    const typedInput = input;
    if (!keepInputOnFailure) {
      setInput("");
    }
    // The send owns its captured images from here (#1231): hand them
    // over before the stream starts, not when it settles.
    onSendStarted?.({ imagePaths });
    let ok = false;
    try {
      await streamReply({
        conversationId: targetId,
        message: trimmed,
        imagePaths,
        signal: controller.signal,
        onChunk: (chunk) =>
          setStreamingText((previous) => (previous ?? "") + chunk),
      });
      if (keepInputOnFailure) {
        setInput((previous) => (previous === typedInput ? "" : previous));
      }
      // The finished reply arrives through the caller's message
      // listener, which also carries any stopped marker.
      ok = true;
    } catch (error) {
      setFailure(toFailure(error));
    } finally {
      abortRef.current = null;
      setStreamingText(null);
      onSendSettled?.({ ok });
    }
  };

  const stop = (): void => {
    abortRef.current?.abort();
  };

  const clearFailure = (): void => {
    setFailure(null);
  };

  return {
    input,
    setInput,
    streamingText,
    failure,
    setFailure,
    clearFailure,
    send,
    stop,
  };
}
