/**
 * Documents for the ruleset builder data layer (#315, part of spec #248).
 * Builder conversations belong to one ruleset and to the creator who
 * started them; their messages belong to the conversation and may carry
 * a proposal. The settings row holds that user's model pick. Mirrors the
 * GM assistant documents, keyed by ruleset instead of campaign.
 */

export type BuilderMessageRole = "user" | "assistant";

/**
 * What happened to a proposal carried by a builder reply: awaiting the
 * creator ("pending"), applied or dismissed by them, or saved by the
 * server as "invalid" after its check refused it (decision #330). Null
 * when the message carries no proposal.
 */
export type BuilderProposalState =
  | "pending"
  | "applied"
  | "dismissed"
  | "invalid";

export interface BuilderConversationDocument {
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface BuilderConversationWithId
  extends BuilderConversationDocument {
  id: string;
  rulesetId: string;
  ownerId: string;
}

export interface BuilderMessageDocument {
  role: BuilderMessageRole;
  content: string;
  /** A reply stopped partway still keeps the text written so far. */
  stoppedPartway: boolean;
  /**
   * The proposal this reply carried, as saved (its shape belongs to the
   * proposals that produce it); null when the reply carries none.
   */
  proposal: unknown;
  proposalState: BuilderProposalState | null;
  createdAt: string;
}

export interface BuilderMessageWithId extends BuilderMessageDocument {
  id: string;
  conversationId: string;
}

export interface BuilderConversationWithMessages {
  conversation: BuilderConversationWithId;
  messages: BuilderMessageWithId[];
}

export interface BuilderSettingsDocument {
  /** The model the user chose for builder requests; null until they do. */
  model: string | null;
  updatedAt: string;
}
