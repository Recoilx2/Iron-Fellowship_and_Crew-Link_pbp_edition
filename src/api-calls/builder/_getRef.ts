import type {
  BuilderMessageRole,
  BuilderProposalState,
} from "api-calls/builder/_builder.type";

/**
 * Identifiers and row mapping for the ruleset builder: one conversation
 * row per creator-started thread on a ruleset, one message row per turn,
 * and one settings row per user holding their model pick. This module is
 * the only place that names these tables; pages and components only ever
 * see conversation, message and settings documents. Mirrors the GM
 * assistant's ref module, keyed by ruleset instead of campaign.
 */

export const BUILDER_CONVERSATIONS_TABLE = "builder_conversations";
export const BUILDER_MESSAGES_TABLE = "builder_messages";
export const BUILDER_SETTINGS_TABLE = "builder_settings";

export interface BuilderConversationRow {
  id: string;
  ruleset_id: string;
  owner_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface BuilderMessageRow {
  id: string;
  conversation_id: string;
  role: BuilderMessageRole;
  content: string;
  stopped_partway: boolean;
  proposal: unknown;
  proposal_state: BuilderProposalState | null;
  created_at: string;
  updated_at: string;
}

export interface BuilderSettingsRow {
  user_id: string;
  model: string | null;
  created_at: string;
  updated_at: string;
}

// The conversation, message and settings row mappings are shared with
// the GM assistant: one definition in
// `api-calls/conversation/conversationRow`, re-exported here so builder
// callers keep their imports and document shapes (#605).
export {
  conversationRowToDocument,
  messageRowToDocument,
  settingsRowToDocument,
} from "api-calls/conversation/conversationRow";
