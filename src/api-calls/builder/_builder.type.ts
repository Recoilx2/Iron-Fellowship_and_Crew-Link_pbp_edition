/**
 * Documents for the builder data layer (#315, part of spec #248; target
 * kind #487, decision #359). One builder serves a ruleset or a playset:
 * a conversation names exactly one target and belongs to the creator
 * who started it; its messages belong to the conversation and may carry
 * a proposal. The settings row holds that user's model pick, for the
 * target it names when it names one. Mirrors the GM assistant
 * documents, keyed by target instead of campaign.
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

/**
 * What a builder conversation belongs to: exactly one ruleset or one
 * playset (decision #359). The builder for a playset is this one
 * builder aimed at a playset target.
 */
export type BuilderTarget =
  | { rulesetId: string }
  | { playsetId: string };

export interface BuilderConversationWithId
  extends BuilderConversationDocument {
  id: string;
  /** The ruleset this conversation belongs to; null for a playset. */
  rulesetId: string | null;
  /** The playset this conversation belongs to; null for a ruleset. */
  playsetId: string | null;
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
  /**
   * The creator's edited version of the proposal (#381), saved while
   * the proposal is pending; null until they save an edit. When
   * carried, it is the version the card shows and Apply sends.
   */
  editedProposal: unknown;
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
