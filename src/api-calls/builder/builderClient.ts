import { BUILDER_CHAT_PATH } from "../../../supabase/functions/builder/protocol";
import { streamChatCompletion } from "../conversation/aiClient";

/**
 * Browser client for the builder server function (spec #248, ticket
 * #317). The browser never sees a model endpoint or its key: it calls
 * the stack's own functions gateway, which proxies to the configured
 * model server. The transport itself is the shared conversation client
 * (`api-calls/conversation/aiClient`, ticket #313); this file binds it
 * to the builder's chat path. The request carries no model: the server
 * falls back to the creator's saved pick, then its first allowed model
 * (the model picker is a later ticket). Every failure maps to a short
 * generic error carrying the server's reference code (or a minted one
 * when the network itself fails), so the page can show it without ever
 * exposing internal details.
 */

// Re-exported so page code keeps one import site for the shared
// protocol's token estimate, as the GM assistant client does.
export { approximateTokensForChars } from "../../../supabase/functions/builder/protocol";

// The shared conversation error under the builder's name: page code
// catches `BuilderRequestError`.
export {
  ConversationRequestError,
  ConversationRequestError as BuilderRequestError,
} from "../conversation/aiClient";
export type {
  ConversationModelOption as BuilderModelOption,
  ConversationModelsResult as BuilderModelsResult,
  ConversationStreamResult as BuilderStreamResult,
} from "../conversation/aiClient";

// The builder's own wording for a failure with no server answer (the
// shared transport's default is neutral). Screens never show it
// directly -- they map the code -- but the error carries it.
const BUILDER_FALLBACK_MESSAGE = "The builder request failed.";

/**
 * Sends one message and streams the reply back as server-sent events,
 * reporting each content chunk as it arrives. Resolves with the full
 * reply; when the caller aborts, the partial text resolves with
 * aborted=true so the caller can mark the reply stopped.
 */
export async function streamBuilderChat(args: {
  conversationId: string;
  message: string;
  signal: AbortSignal;
  onChunk: (content: string) => void;
}) {
  const { conversationId, message, signal, onChunk } = args;
  return streamChatCompletion({
    path: BUILDER_CHAT_PATH,
    body: { conversationId, message },
    signal,
    onChunk,
    fallbackMessage: BUILDER_FALLBACK_MESSAGE,
  });
}
