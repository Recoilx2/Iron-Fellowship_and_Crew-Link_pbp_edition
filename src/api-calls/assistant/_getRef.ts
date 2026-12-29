import { rowPayloadToChange } from "api-calls/realtime/listenToRows";
import type {
  PostgresChangePayload,
  RowChange,
} from "api-calls/realtime/listenToRows";
import type {
  AssistantApprovalMode,
  AssistantContextChoice,
  AssistantMessageRole,
  AssistantProposalState,
  AssistantSettingsDocument,
} from "api-calls/assistant/_assistant.type";
import { settingsRowToDocument as sharedSettingsRowToDocument } from "api-calls/conversation/conversationRow";

/**
 * Identifiers and row mapping for the GM assistant: one conversation row
 * per GM-started thread, one message row per turn, one settings row per
 * (campaign, GM) holding the model and the saved context choice, and one
 * row per kept outline version holding replaced outline text for Undo.
 * The data
 * layer is the only place that names these tables, the live-update channels
 * and the row filters; stores, tabs and components only ever see
 * conversation, message, settings and version documents.
 */

export const ASSISTANT_CONVERSATIONS_TABLE = "assistant_conversations";
export const ASSISTANT_MESSAGES_TABLE = "assistant_messages";
export const ASSISTANT_SETTINGS_TABLE = "assistant_settings";
export const ASSISTANT_OUTLINE_VERSIONS_TABLE = "assistant_outline_versions";

/**
 * One shared shape behind the four channel/filter pairs below: every
 * assistant live-update channel is `<prefix>:<id>` with a matching
 * `<column>=eq.<id>` row filter. The named wrappers keep the per-table
 * prefix and column beside their table; the bodies share this helper so
 * the shape cannot drift between families. No behavior change.
 */
function assistantChannelName(prefix: string, id: string): string {
  return `${prefix}:${id}`;
}

function assistantChannelFilter(column: string, id: string): string {
  return `${column}=eq.${id}`;
}

// The payload branching itself is the shared rowPayloadToChange in
// realtime/listenToRows; the wrappers below only supply the key.
function idKey(partial: { id?: unknown }): string | null {
  return typeof partial.id === "string" ? partial.id : null;
}

export interface AssistantOutlineVersionRow {
  id: string;
  campaign_id: string;
  created_by: string | null;
  content: string;
  created_at: string;
}

export interface AssistantOutlineVersion {
  id: string;
  campaignId: string;
  content: string;
  createdBy: string | null;
  createdAt: string;
}

export function outlineVersionRowToDocument(
  row: AssistantOutlineVersionRow
): AssistantOutlineVersion {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    content: row.content,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export function constructAssistantOutlineVersionsChannelName(
  campaignId: string
): string {
  return assistantChannelName("assistant-outline-versions", campaignId);
}

export function constructAssistantOutlineVersionsFilter(
  campaignId: string
): string {
  return assistantChannelFilter("campaign_id", campaignId);
}

export function assistantOutlineVersionPayloadToChange(
  payload: PostgresChangePayload<AssistantOutlineVersionRow>
): RowChange<AssistantOutlineVersionRow> | null {
  return rowPayloadToChange(payload, idKey);
}

export interface AssistantConversationRow {
  id: string;
  campaign_id: string;
  owner_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface AssistantMessageRow {
  id: string;
  conversation_id: string;
  role: AssistantMessageRole;
  content: string;
  stopped_partway: boolean;
  proposal_state: AssistantProposalState | null;
  applied_version_id: string | null;
  /** The images this message carries, as stored paths (#413). */
  image_paths: string[];
  /** Whether the writing model takes tools (#977); null as in the document. */
  model_takes_tools: boolean | null;
  created_at: string;
  updated_at: string;
}

export interface AssistantSettingsRow {
  campaign_id: string;
  gm_id: string;
  model: string | null;
  context: AssistantContextChoice;
  /** The approval mode (#411); null reads as the default, explicit. */
  approval_mode: string | null;
  /** The vision model for image input (#411); null until one is chosen. */
  vision_model: string | null;
  created_at: string;
  updated_at: string;
}

export function constructAssistantConversationsChannelName(
  campaignId: string
): string {
  return assistantChannelName("assistant-conversations", campaignId);
}

export function constructAssistantConversationsFilter(
  campaignId: string
): string {
  return assistantChannelFilter("campaign_id", campaignId);
}

export function constructAssistantMessagesChannelName(
  conversationId: string
): string {
  return assistantChannelName("assistant-messages", conversationId);
}

export function constructAssistantMessagesFilter(
  conversationId: string
): string {
  return assistantChannelFilter("conversation_id", conversationId);
}

// There is deliberately no assistant-settings channel constructor: no
// listener opens assistant-settings:<campaignId> — settings are read and
// saved over REST, and the realtime allowlist dropped the speculative
// entry (migration 20261121000007_realtime_assistant_prune_settings.sql).

// The conversation, message and settings row mappings are shared with
// the ruleset builder: one definition in
// `api-calls/conversation/conversationRow`, re-exported here so assistant
// callers keep their imports (#605). The assistant's own settings mapping
// below wraps the shared one: its row carries the options columns (#411)
// beside the shared model and context choice.
export {
  conversationRowToDocument,
  messageRowToDocument,
  settingsRowToDocument,
} from "api-calls/conversation/conversationRow";

/**
 * The assistant's settings row as its document: the shared model and
 * context choice mapping, plus the options (#411) — the approval mode
 * (explicit unless the row says auto-apply) and the vision model (null
 * until one is chosen).
 */
export function assistantSettingsRowToDocument(
  row: AssistantSettingsRow
): AssistantSettingsDocument {
  const base = sharedSettingsRowToDocument(row);
  return {
    ...base,
    approvalMode: row.approval_mode === "auto-apply" ? "auto-apply" : "explicit",
    visionModel:
      typeof row.vision_model === "string" && row.vision_model.trim().length > 0
        ? row.vision_model
        : null,
  };
}

/**
 * Columns for saving a GM's settings: the chosen model (or null until they
 * choose one), the saved context choice (references only, never text) and
 * the options (#411): the approval mode and the vision model (or null to
 * clear it).
 */
export function settingsDocumentToColumns(params: {
  model: string | null;
  context: AssistantContextChoice;
  approvalMode: AssistantApprovalMode;
  visionModel: string | null;
}): Pick<
  AssistantSettingsRow,
  "model" | "context" | "approval_mode" | "vision_model"
> {
  return {
    model: params.model,
    context: params.context,
    approval_mode: params.approvalMode,
    vision_model: params.visionModel,
  };
}

export function assistantConversationPayloadToChange(
  payload: PostgresChangePayload<AssistantConversationRow>
): RowChange<AssistantConversationRow> | null {
  return rowPayloadToChange(payload, idKey);
}

export function assistantMessagePayloadToChange(
  payload: PostgresChangePayload<AssistantMessageRow>
): RowChange<AssistantMessageRow> | null {
  return rowPayloadToChange(payload, idKey);
}

export function assistantSettingsPayloadToChange(
  payload: PostgresChangePayload<AssistantSettingsRow>
): RowChange<AssistantSettingsRow> | null {
  return rowPayloadToChange(
    payload,
    (partial) =>
      typeof partial.campaign_id === "string" &&
      typeof partial.gm_id === "string"
        ? `${partial.campaign_id}:${partial.gm_id}`
        : null
  );
}
