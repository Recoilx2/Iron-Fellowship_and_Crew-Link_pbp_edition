import type { AssistantContextChoice } from "./_assistant.type";
// The wire protocol is shared with the server function (ticket #151): one
// source for the route paths, the outline-proposal markers, the token
// estimate and the request mode, so the two sides cannot drift.
import {
  GM_ASSISTANT_CHAT_PATH,
  GM_ASSISTANT_CONTEXT_SIZE_PATH,
  GM_ASSISTANT_MODELS_PATH,
  type AssistantRequestMode,
  type GmAssistantProposalEvent,
} from "../../../supabase/functions/gm-assistant/protocol";
import {
  ConversationRequestError,
  conversationAuthHeaders,
  conversationFunctionsBaseUrl,
  conversationNetworkFailure,
  fetchConversationModels,
  streamChatCompletion,
  throwForConversationStatus,
} from "../conversation/aiClient";

/**
 * Browser client for the GM assistant server function (spec #10). The
 * browser never sees the model endpoint or its key: it calls the stack's
 * own functions gateway, which proxies to the configured model server.
 * The transport itself is the shared conversation client
 * (`api-calls/conversation/aiClient`, ticket #313); this file binds it
 * to the GM assistant's paths and keeps the assistant's own calls (the
 * context size) beside it. Every failure maps to a short generic error
 * carrying the server's reference code (or a minted one when the
 * network itself fails), so the panel can show it without ever exposing
 * internal details.
 */

// Re-exported so panel code keeps one import site for the shared protocol.
export {
  approximateTokensForChars,
  extractOutlineProposal,
  OUTLINE_PROPOSAL_BEGIN,
  OUTLINE_PROPOSAL_END,
  type AssistantRequestMode,
} from "../../../supabase/functions/gm-assistant/protocol";

// The shared conversation error under the assistant's name: panel code
// and its tests keep catching `AssistantRequestError`.
export {
  ConversationRequestError,
  ConversationRequestError as AssistantRequestError,
} from "../conversation/aiClient";
export type {
  ConversationModelOption as AssistantModelOption,
  ConversationModelsResult as AssistantModelsResult,
  ConversationStreamResult as AssistantStreamResult,
} from "../conversation/aiClient";

export interface AssistantContextSizeItem {
  key: string;
  label: string;
  chars: number;
  tokens: number;
}

export interface AssistantContextUnavailable {
  key: string;
  reason: string;
}

export interface AssistantContextSize {
  items: AssistantContextSizeItem[];
  totalChars: number;
  totalTokens: number;
  instructionChars: number;
  instructionTokens: number;
  unavailable: AssistantContextUnavailable[];
}

// The assistant's own wording for a failure with no server answer (the
// shared transport's default is neutral). Screens never show it
// directly -- they map the code -- but the error carries it.
const ASSISTANT_FALLBACK_MESSAGE = "The assistant request failed.";

const MODELS_PATH = GM_ASSISTANT_MODELS_PATH;
const CONTEXT_SIZE_PATH = GM_ASSISTANT_CONTEXT_SIZE_PATH;
const CHAT_PATH = GM_ASSISTANT_CHAT_PATH;

/**
 * Lists the models the server offers for a campaign, each with an
 * approximate context size, plus the host (never credentials or path) of
 * the endpoint the server sends material to, or null when it isn't told. Throws AssistantRequestError with code
 * NOT_SET_UP when the operator has not configured a model server.
 */
export async function fetchAssistantModels(
  campaignId: string,
  options?: { signal?: AbortSignal }
) {
  return fetchConversationModels({
    path: MODELS_PATH,
    query: { campaignId },
    signal: options?.signal,
    fallbackMessage: ASSISTANT_FALLBACK_MESSAGE,
  });
}

/**
 * Asks the server how big the GM's saved context is for a campaign:
 * per-item sizes built by the same code the chat path uses, plus the
 * instruction overhead and the saved references it had to skip. Throws
 * AssistantRequestError with the server code otherwise. With `preview`,
 * sizes that list of references instead (one batched request; nothing is
 * saved), so every candidate can show a size before it is ticked.
 */
export async function fetchAssistantContextSize(
  campaignId: string,
  options?: { signal?: AbortSignal; preview?: AssistantContextChoice }
): Promise<AssistantContextSize> {
  let response: Response;
  try {
    const headers = await conversationAuthHeaders();
    if (options?.preview) {
      // A preview list of references is sized in one batched POST.
      headers.set("Content-Type", "application/json");
      response = await fetch(
        `${conversationFunctionsBaseUrl()}${CONTEXT_SIZE_PATH}`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ campaignId, context: options.preview }),
          signal: options.signal,
        }
      );
    } else {
      response = await fetch(
        `${conversationFunctionsBaseUrl()}${CONTEXT_SIZE_PATH}?campaignId=${encodeURIComponent(campaignId)}`,
        { headers, signal: options?.signal }
      );
    }
  } catch (error) {
    if (error instanceof ConversationRequestError) {
      throw error;
    }
    // An aborted preview (the Context tab closed) is not a failure: rethrow
    // without minting or logging a reference, like the chat path.
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw conversationNetworkFailure(
      CONTEXT_SIZE_PATH,
      ASSISTANT_FALLBACK_MESSAGE
    );
  }
  if (!response.ok) {
    await throwForConversationStatus(
      response,
      CONTEXT_SIZE_PATH,
      ASSISTANT_FALLBACK_MESSAGE
    );
  }
  const parsed = (await response.json()) as {
    items?: Array<{ key?: unknown; label?: unknown; chars?: unknown; tokens?: unknown }>;
    unavailable?: Array<{ key?: unknown; reason?: unknown }>;
    totalChars?: unknown;
    totalTokens?: unknown;
    instructionChars?: unknown;
    instructionTokens?: unknown;
  };
  const items = Array.isArray(parsed.items)
    ? parsed.items
        .filter(
          (entry) =>
            typeof entry.key === "string" &&
            typeof entry.label === "string" &&
            typeof entry.chars === "number" &&
            typeof entry.tokens === "number"
        )
        .map((entry) => ({
          key: entry.key as string,
          label: entry.label as string,
          chars: entry.chars as number,
          tokens: entry.tokens as number,
        }))
    : [];
  const unavailable = Array.isArray(parsed.unavailable)
    ? parsed.unavailable
        .filter(
          (entry) => typeof entry.key === "string" && typeof entry.reason === "string"
        )
        .map((entry) => ({ key: entry.key as string, reason: entry.reason as string }))
    : [];
  return {
    items,
    totalChars: typeof parsed.totalChars === "number" ? parsed.totalChars : 0,
    totalTokens: typeof parsed.totalTokens === "number" ? parsed.totalTokens : 0,
    instructionChars:
      typeof parsed.instructionChars === "number" ? parsed.instructionChars : 0,
    instructionTokens:
      typeof parsed.instructionTokens === "number" ? parsed.instructionTokens : 0,
    unavailable,
  };
}

/**
 * Sends one message and streams the reply back as server-sent events,
 * reporting each content chunk as it arrives. Resolves with the full
 * reply; when the caller aborts, the partial text resolves with
 * aborted=true so the panel can mark the reply stopped.
 */
export async function streamAssistantChat(args: {
  conversationId: string;
  message: string;
  /** The images attached to this message, as stored paths (#413). A
   * message may be images only, so the text may be empty beside them. */
  imagePaths?: readonly string[];
  /** Dedicated outline-revision mode: the server includes the current
   * outline and asks for a marked complete replacement. Defaults to chat. */
  mode?: AssistantRequestMode;
  signal: AbortSignal;
  onChunk: (content: string) => void;
  /** Proposal events the server streams after the reply is saved (#407). */
  onEvent?: (event: GmAssistantProposalEvent) => void;
}) {
  const {
    conversationId,
    message,
    imagePaths,
    mode,
    signal,
    onChunk,
    onEvent,
  } = args;
  return streamChatCompletion({
    path: CHAT_PATH,
    body: {
      conversationId,
      message,
      ...(imagePaths && imagePaths.length > 0 ? { imagePaths } : {}),
      ...(mode === "outline-revision" ? { mode } : {}),
    },
    signal,
    onChunk,
    onEvent: onEvent
      ? (event) => onEvent(event as GmAssistantProposalEvent)
      : undefined,
    fallbackMessage: ASSISTANT_FALLBACK_MESSAGE,
  });
}
