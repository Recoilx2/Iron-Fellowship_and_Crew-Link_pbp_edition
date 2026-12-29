import { AssistantRequestError } from "api-calls/assistant/gmAssistantClient";
import { GM_ASSISTANT_PICK_VISION_MODEL_MESSAGE } from "../../../../../../supabase/functions/gm-assistant/protocol";
import {
  conversationFailureReference,
  toConversationFailure,
  type ConversationRequestErrorShape,
} from "components/shared/Conversation/conversationFailure";

export interface AssistantFailure {
  code: string;
  message: string;
  ref: string;
}

const GENERIC_MESSAGE = "The assistant request failed.";

/**
 * Fixed client text per server code, covering every code the gm-assistant
 * function sends. Server or gateway wording never reaches the screen.
 * The mapping itself is the shared conversation failure helper's
 * (ticket #313); this file binds it to the assistant's codes and its
 * error class.
 */
const MESSAGES_BY_CODE: Record<string, string> = {
  NOT_SET_UP: "The assistant isn't set up on this server.",
  FORBIDDEN: "Only a GM of this campaign can use the assistant.",
  UNAUTHORIZED: "Sign in again and retry.",
  INVALID_REQUEST: "The assistant couldn't handle that request.",
  CONVERSATION_NOT_FOUND: "That conversation wasn't found.",
  UPSTREAM_ERROR: GENERIC_MESSAGE,
  PAYLOAD_TOO_LARGE: "That request was too large.",
  // The GM sent images and no model is set up to see them (#414): the
  // shared wire text, so the browser and the function say the same thing.
  VISION_MODEL_REQUIRED: GM_ASSISTANT_PICK_VISION_MODEL_MESSAGE,
};

// The shared extractor under the assistant's class name. In production
// it matches the shared default (the same class), but the panel tests
// mock this client with their own error class, so the check must run
// against the class panel code actually catches.
function extractAssistantRequestError(
  error: unknown
): ConversationRequestErrorShape | null {
  return error instanceof AssistantRequestError
    ? { code: error.code, ref: error.ref }
    : null;
}

/**
 * Turns anything thrown on an assistant path into what the GM may see
 * (story 38): fixed client text plus a reference. The text comes from
 * the error's code, never from the error's own message; an
 * AssistantRequestError keeps the server's `ref`. Any other failure
 * (for example "Failed to fetch") gets the generic message. The
 * reference is the one already logged for the error when there is one
 * (see `createApiFunction`), else a new one.
 */
export function toAssistantFailure(error: unknown): AssistantFailure {
  return toConversationFailure(error, {
    messagesByCode: MESSAGES_BY_CODE,
    genericMessage: GENERIC_MESSAGE,
    extractRequestError: extractAssistantRequestError,
  });
}

/**
 * The reference to show for a thrown error: the server's when it gave
 * one, else the one already logged for it, else a new one.
 */
export function referenceFor(error: unknown): string {
  return conversationFailureReference(error, extractAssistantRequestError);
}

/** `message (ref: ABC123)`, the shape every assistant error is shown in. */
export { withReference } from "components/shared/Conversation/conversationFailure";
