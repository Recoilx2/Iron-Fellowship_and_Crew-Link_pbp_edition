import { BuilderRequestError } from "api-calls/builder/builderClient";
import {
  conversationFailureReference,
  toConversationFailure,
  type ConversationFailure,
  type ConversationRequestErrorShape,
} from "components/shared/Conversation/conversationFailure";

const GENERIC_MESSAGE = "The builder request failed.";

/**
 * Fixed client text per server code, covering every code the builder
 * function sends. Server or gateway wording never reaches the screen.
 * The mapping itself is the shared conversation failure helper's
 * (ticket #313); this file binds it to the builder's codes and its
 * error class.
 */
const MESSAGES_BY_CODE: Record<string, string> = {
  NOT_SET_UP: "The builder isn't set up on this server.",
  FORBIDDEN: "Only this ruleset's creator can use the builder.",
  UNAUTHORIZED: "Sign in again and retry.",
  INVALID_REQUEST: "The builder couldn't handle that request.",
  CONVERSATION_NOT_FOUND: "That conversation wasn't found.",
  MODEL_NOT_ALLOWED: "That model isn't available.",
  UPSTREAM_ERROR: GENERIC_MESSAGE,
};

// The shared extractor under the builder's class name. In production
// it matches the shared default (the same class), but page tests mock
// this client with their own error class, so the check must run
// against the class page code actually catches.
function extractBuilderRequestError(
  error: unknown
): ConversationRequestErrorShape | null {
  return error instanceof BuilderRequestError
    ? { code: error.code, ref: error.ref }
    : null;
}

/**
 * Turns anything thrown on a builder path into what the creator may
 * see: fixed client text plus a reference. The text comes from the
 * error's code, never from the error's own message; a
 * BuilderRequestError keeps the server's `ref`. Any other failure
 * (for example "Failed to fetch") gets the generic message. The
 * reference is the one already logged for the error when there is one
 * (see `createApiFunction`), else a new one.
 */
export function toBuilderFailure(error: unknown): ConversationFailure {
  return toConversationFailure(error, {
    messagesByCode: MESSAGES_BY_CODE,
    genericMessage: GENERIC_MESSAGE,
    extractRequestError: extractBuilderRequestError,
  });
}

/**
 * The reference to show for a thrown error: the server's when it gave
 * one, else the one already logged for it, else a new one.
 */
export function referenceFor(error: unknown): string {
  return conversationFailureReference(error, extractBuilderRequestError);
}

/** `message (ref: ABC123)`, the shape every builder error is shown in. */
export { withReference } from "components/shared/Conversation/conversationFailure";
