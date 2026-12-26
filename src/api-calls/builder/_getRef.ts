import type {
  BuilderConversationDocument,
  BuilderMessageDocument,
  BuilderMessageRole,
  BuilderProposalState,
  BuilderSettingsDocument,
  BuilderTarget,
} from "api-calls/builder/_builder.type";

/**
 * Identifiers and row mapping for the builder: one conversation row
 * per creator-started thread on its target (a ruleset or a playset,
 * decision #359), one message row per turn, and one settings row per
 * user holding their model pick. This module is the only place that
 * names these tables; pages and components only ever see conversation,
 * message and settings documents. Mirrors the GM assistant's ref
 * module, keyed by target instead of campaign.
 */

export const BUILDER_CONVERSATIONS_TABLE = "builder_conversations";
export const BUILDER_MESSAGES_TABLE = "builder_messages";
export const BUILDER_SETTINGS_TABLE = "builder_settings";

export interface BuilderConversationRow {
  id: string;
  ruleset_id: string | null;
  playset_id: string | null;
  owner_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

/**
 * The target columns a builder target names: exactly one of ruleset
 * or playset, non-blank (the tables refuse anything else). A target
 * passed as undefined names neither, for the settings row's legacy
 * both-null pick.
 */
export function targetColumnsOf(target: BuilderTarget | undefined): {
  ruleset_id: string | null;
  playset_id: string | null;
} {
  if (!target) {
    return { ruleset_id: null, playset_id: null };
  }
  const rulesetId = "rulesetId" in target ? target.rulesetId : undefined;
  const playsetId = "playsetId" in target ? target.playsetId : undefined;
  const ruleset = rulesetId?.trim() ?? "";
  const playset = playsetId?.trim() ?? "";
  if ((ruleset && playset) || (!ruleset && !playset)) {
    throw new Error(
      "A builder conversation needs exactly one target: a ruleset or a playset."
    );
  }
  return ruleset
    ? { ruleset_id: ruleset, playset_id: null }
    : { ruleset_id: null, playset_id: playset };
}

export interface BuilderMessageRow {
  id: string;
  conversation_id: string;
  role: BuilderMessageRole;
  content: string;
  stopped_partway: boolean;
  proposal: unknown;
  proposal_state: BuilderProposalState | null;
  edited_proposal: unknown;
  created_at: string;
  updated_at: string;
}

export interface BuilderSettingsRow {
  user_id: string;
  ruleset_id: string | null;
  playset_id: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
}

export function conversationRowToDocument(
  row: BuilderConversationRow
): BuilderConversationDocument {
  return {
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function roleOf(row: BuilderMessageRow): BuilderMessageRole {
  if (row.role === "assistant") {
    return "assistant";
  }
  if (row.role === "user") {
    return "user";
  }
  throw new Error(
    `Unknown builder message role: ${String(
      (row as { role?: unknown }).role
    )}`
  );
}

export function messageRowToDocument(
  row: BuilderMessageRow
): BuilderMessageDocument {
  return {
    role: roleOf(row),
    content: row.content,
    stoppedPartway: row.stopped_partway,
    proposal: row.proposal ?? null,
    proposalState: row.proposal_state ?? null,
    editedProposal: row.edited_proposal ?? null,
    createdAt: row.created_at,
  };
}

export function settingsRowToDocument(
  row: BuilderSettingsRow
): BuilderSettingsDocument {
  return {
    model: row.model,
    updatedAt: row.updated_at,
  };
}
