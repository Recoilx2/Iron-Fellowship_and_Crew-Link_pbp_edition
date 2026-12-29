/**
 * Documents for the GM assistant data layer. Conversations and their
 * messages belong to the GM who started them; the settings row holds that
 * GM's model choice and saved context choice for the campaign. The context
 * choice stores references only, never text: the server builds the actual
 * context from these references at request time.
 */

export type AssistantMessageRole = "user" | "assistant";

export interface AssistantConversationDocument {
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantConversationWithId
  extends AssistantConversationDocument {
  id: string;
  campaignId: string;
  ownerId: string;
}

/**
 * What the GM did with an outline proposal carried by a reply: applied it
 * or dismissed it. A proposal that was undone, or never acted on, is null.
 */
export type AssistantProposalState = "applied" | "dismissed";

export interface AssistantMessageDocument {
  role: AssistantMessageRole;
  content: string;
  /** A reply stopped partway still keeps the text written so far. */
  stoppedPartway: boolean;
  /** Null until the GM applies or dismisses the reply's outline proposal. */
  proposalState: AssistantProposalState | null;
  /**
   * The outline version this reply's Apply kept, for Undo; null when none
   * was kept, or once that version was undone or pruned.
   */
  appliedVersionId: string | null;
  /**
   * The images the message carries, as stored paths in the private
   * assistant-images bucket (#413); empty for a message with none.
   */
  imagePaths: string[];
  /**
   * Whether the model that wrote this reply takes tools (#977), saved
   * beside the reply when the server wrote it: false is a reply from a
   * model offered no tools, true one from a model that takes them.
   * Null on the GM's own messages and on replies saved before the
   * record existed; absent only on documents built without the row.
   */
  modelTakesTools?: boolean | null;
  createdAt: string;
}

export interface AssistantMessageWithId extends AssistantMessageDocument {
  id: string;
  conversationId: string;
}

// The context-reference types are shared with the server function through
// `protocol.ts` (ticket #151): one source, so the two sides of the wire
// cannot drift.
import type { AssistantContextChoice } from "../../../supabase/functions/gm-assistant/protocol";

export {
  emptyAssistantContextChoice,
  type AssistantChannelReference,
  type AssistantContextChoice,
  type AssistantItemReference,
} from "../../../supabase/functions/gm-assistant/protocol";

export interface AssistantSettingsDocument {
  /** The model the GM chose; null until they choose one. */
  model: string | null;
  context: AssistantContextChoice;
  /**
   * How proposals are approved (#411): "explicit" (the default, the GM
   * applies or dismisses each one) or "auto-apply".
   */
  approvalMode: AssistantApprovalMode;
  /** The vision model the GM chose for image input; null until they choose one. */
  visionModel: string | null;
  updatedAt: string;
}

/** The approval modes a GM can pick for their assistant (#411). */
export type AssistantApprovalMode = "explicit" | "auto-apply";
