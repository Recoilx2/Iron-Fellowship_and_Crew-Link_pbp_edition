import {
  BUILDER_CHAT_PATH,
  BUILDER_MODELS_PATH,
  type BuilderTargetKind,
} from "../../../supabase/functions/builder/protocol";
import {
  fetchConversationModels,
  streamChatCompletion,
} from "../conversation/aiClient";
import type { BuilderTarget } from "./_builder.type";

/**
 * Browser client for the builder server function (spec #248, tickets
 * #316-#318). The browser never sees a model endpoint or its key: it
 * calls the stack's own functions gateway, which proxies to the
 * configured model server. The transport itself is the shared
 * conversation client (`api-calls/conversation/aiClient`, ticket
 * #313); this file binds it to the builder's models and chat paths.
 * A chat request carries the picker's chosen model when one is given;
 * without one the server falls back to the creator's saved pick, then
 * its first allowed model. Every failure maps to a short generic
 * error carrying the server's reference code (or a minted one when
 * the network itself fails), so the page can show it without ever
 * exposing internal details.
 */

// Re-exported so page code keeps one import site for the shared
// protocol's token estimate, as the GM assistant client does.
export { approximateTokensForChars } from "../../../supabase/functions/builder/protocol";

// The shared conversation error under the builder's name: page code
// catches `BuilderRequestError`.
export { ConversationRequestError as BuilderRequestError } from "../conversation/aiClient";
export type {
  ConversationModelOption as BuilderModelOption,
  ConversationModelsResult as BuilderModelsResult,
} from "../conversation/aiClient";

// The builder's own wording for a failure with no server answer (the
// shared transport's default is neutral). Screens never show it
// directly -- they map the code -- but the error carries it.
const BUILDER_FALLBACK_MESSAGE = "The builder request failed.";

/**
 * Lists the models the server allows the target's creator to pick
 * from (`GET /builder/models?rulesetId=...` or `?playsetId=...`, #376),
 * each with an approximate context size, plus the host (never
 * credentials or path) of the endpoint the server sends material to,
 * or null when it isn't told. Throws BuilderRequestError with code
 * NOT_SET_UP when the operator has not configured a model server.
 */
export async function fetchBuilderModels(
  target: BuilderTarget,
  options?: { signal?: AbortSignal }
) {
  return fetchConversationModels({
    path: BUILDER_MODELS_PATH,
    query:
      "rulesetId" in target
        ? { rulesetId: target.rulesetId }
        : { playsetId: target.playsetId },
    signal: options?.signal,
    fallbackMessage: BUILDER_FALLBACK_MESSAGE,
  });
}

/**
 * Sends one message and streams the reply back as server-sent events,
 * reporting each content chunk as it arrives. Resolves with the full
 * reply; when the caller aborts, the partial text resolves with
 * aborted=true so the caller can mark the reply stopped.
 */
export async function streamBuilderChat(args: {
  conversationId: string;
  message: string;
  /**
   * Which kind of target the conversation belongs to (a ruleset or a
   * playset, #487); omitted, the server reads it from the conversation.
   */
  targetKind?: BuilderTargetKind;
  /** The picker's chosen model; omitted to use the server's fallback. */
  model?: string;
  /**
   * The documents ticked for this conversation (#326): sent with
   * every chat request and never saved server-side, where they bound
   * what the model's `read_document` tool may read.
   */
  documentIds?: string[];
  signal: AbortSignal;
  onChunk: (content: string) => void;
}) {
  const { conversationId, message, targetKind, model, documentIds, signal, onChunk } = args;
  return streamChatCompletion({
    path: BUILDER_CHAT_PATH,
    body: {
      conversationId,
      message,
      ...(targetKind ? { targetKind } : {}),
      ...(model ? { model } : {}),
      ...(documentIds && documentIds.length > 0 ? { documentIds } : {}),
    },
    signal,
    onChunk,
    fallbackMessage: BUILDER_FALLBACK_MESSAGE,
  });
}
