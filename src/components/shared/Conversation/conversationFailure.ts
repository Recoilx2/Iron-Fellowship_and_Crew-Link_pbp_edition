import { ConversationRequestError } from "api-calls/conversation/aiClient";
import { shownReference } from "functions/errorReference";

/**
 * A failure as a conversation surface shows it: fixed client text plus
 * the reference the failure was logged under. Server or gateway wording
 * never reaches the screen; the text comes from the error's code, never
 * from the error's own message.
 */
export interface ConversationFailure {
  code: string;
  message: string;
  ref: string;
}

/** The parts of a conversation-endpoint failure the screen may use. */
export interface ConversationRequestErrorShape {
  code: string;
  ref: string | null;
}

/**
 * Reads a thrown error as a conversation-endpoint failure, or null when
 * it is anything else. A caller whose client throws its own error class
 * (the GM assistant's, in tests and in the panel) passes its own
 * extractor so its errors keep their code and server reference.
 */
export type ExtractConversationRequestError = (
  error: unknown
) => ConversationRequestErrorShape | null;

const defaultExtract: ExtractConversationRequestError = (error) =>
  error instanceof ConversationRequestError
    ? { code: error.code, ref: error.ref }
    : null;

/**
 * Turns anything thrown on a conversation path into what the user may
 * see: the fixed text for the error's code (generic text for a code the
 * caller did not list, or for any other failure) plus a reference. An
 * endpoint failure keeps the server's `ref`; any other failure gets the
 * reference already logged for it, else a new one.
 */
export function toConversationFailure(
  error: unknown,
  options: {
    messagesByCode: Record<string, string>;
    genericMessage?: string;
    extractRequestError?: ExtractConversationRequestError;
  }
): ConversationFailure {
  const genericMessage = options.genericMessage ?? "The request failed.";
  const extracted = (options.extractRequestError ?? defaultExtract)(error);
  if (extracted) {
    const message = Object.prototype.hasOwnProperty.call(
      options.messagesByCode,
      extracted.code
    )
      ? options.messagesByCode[extracted.code]
      : genericMessage;
    return {
      code: extracted.code,
      message,
      ref: extracted.ref ?? shownReference(error),
    };
  }
  return {
    code: "UPSTREAM_ERROR",
    message: genericMessage,
    ref: shownReference(error),
  };
}

/**
 * The reference to show for a thrown error: the server's when it gave
 * one, else the one already logged for it, else a new one.
 */
export function conversationFailureReference(
  error: unknown,
  extractRequestError: ExtractConversationRequestError = defaultExtract
): string {
  const extracted = extractRequestError(error);
  return extracted?.ref ?? shownReference(error);
}

/** `message (ref: ABC123)`, the shape every conversation error is shown in. */
export function withReference(message: string, ref: string): string {
  return `${message} (ref: ${ref})`;
}
