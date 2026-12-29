/**
 * Shared row mapping for AI conversations: the GM assistant and the
 * ruleset builder mirror each other (one conversation row per thread, one
 * message row per turn, one settings row per owner), and their common
 * columns map to documents the same way, so that mapping lives here once
 * instead of in each family's `_getRef.ts` (#605). The families differ
 * only in their own column: assistant messages carry `applied_version_id`
 * (the outline version an Apply kept), builder messages carry `proposal`,
 * and assistant settings carry a saved `context` choice. The overloads
 * keep each family's document exactly as it was: a row carrying its
 * family's column maps with that family's field, and a row without one
 * maps without it. A builder message also carries `edited_proposal`
 * (the owner's edit of the proposal, decision #359). Both `_getRef.ts` modules re-export these helpers, so
 * callers and the stored document shapes are unchanged.
 */

export type ConversationMessageRole = "user" | "assistant";

interface ConversationRow {
  title: string;
  created_at: string;
  updated_at: string;
}

interface ConversationDocument {
  title: string;
  createdAt: string;
  updatedAt: string;
}

export function conversationRowToDocument(
  row: ConversationRow
): ConversationDocument {
  return {
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function roleOf(
  row: { role: unknown },
  kind: "assistant" | "builder"
): ConversationMessageRole {
  if (row.role === "assistant") {
    return "assistant";
  }
  if (row.role === "user") {
    return "user";
  }
  throw new Error(
    `Unknown ${kind} message role: ${String(row.role)}`
  );
}

interface ConversationMessageRowBase<ProposalState> {
  role: ConversationMessageRole;
  content: string;
  stopped_partway: boolean;
  proposal_state: ProposalState;
  created_at: string;
}

interface MessageRowWithAppliedVersion<ProposalState>
  extends ConversationMessageRowBase<ProposalState> {
  applied_version_id: string | null;
  /** The images an assistant message carries (#413). */
  image_paths?: readonly string[];
  /**
   * Whether the model that wrote an assistant reply takes tools
   * (#977); null on the GM's own messages and on replies saved before
   * the column existed.
   */
  model_takes_tools?: boolean | null;
}

interface MessageRowWithProposal<ProposalState>
  extends ConversationMessageRowBase<ProposalState> {
  proposal: unknown;
  edited_proposal?: unknown;
}

interface ConversationMessageDocumentBase<ProposalState> {
  role: ConversationMessageRole;
  content: string;
  stoppedPartway: boolean;
  proposalState: ProposalState;
  createdAt: string;
}

interface MessageDocumentWithAppliedVersion<ProposalState>
  extends ConversationMessageDocumentBase<ProposalState> {
  appliedVersionId: string | null;
  /** The images the message carries, as stored paths (#413). */
  imagePaths: string[];
  /**
   * Whether the model that wrote an assistant reply takes tools
   * (#977), so its no-tools notice follows that model; null when no
   * model wrote the message or the reply predates the record.
   */
  modelTakesTools: boolean | null;
}

interface MessageDocumentWithProposal<ProposalState>
  extends ConversationMessageDocumentBase<ProposalState> {
  proposal: unknown;
  editedProposal: unknown;
}

export function messageRowToDocument<ProposalState>(
  row: MessageRowWithAppliedVersion<ProposalState>
): MessageDocumentWithAppliedVersion<ProposalState>;
export function messageRowToDocument<ProposalState>(
  row: MessageRowWithProposal<ProposalState>
): MessageDocumentWithProposal<ProposalState>;
export function messageRowToDocument(
  row: ConversationMessageRowBase<unknown> & {
    applied_version_id?: string | null;
    image_paths?: readonly string[];
    model_takes_tools?: boolean | null;
    proposal?: unknown;
    edited_proposal?: unknown;
  }
): ConversationMessageDocumentBase<unknown> & {
  appliedVersionId?: string | null;
  imagePaths?: string[];
  modelTakesTools?: boolean | null;
  proposal?: unknown;
  editedProposal?: unknown;
} {
  if ("applied_version_id" in row) {
    return {
      role: roleOf(row, "assistant"),
      content: row.content,
      stoppedPartway: row.stopped_partway,
      proposalState: row.proposal_state ?? null,
      appliedVersionId: row.applied_version_id ?? null,
      imagePaths: [...(row.image_paths ?? [])],
      modelTakesTools: row.model_takes_tools ?? null,
      createdAt: row.created_at,
    };
  }
  return {
    role: roleOf(row, "builder"),
    content: row.content,
    stoppedPartway: row.stopped_partway,
    proposal: row.proposal ?? null,
    proposalState: row.proposal_state ?? null,
    editedProposal: row.edited_proposal ?? null,
    createdAt: row.created_at,
  };
}

interface ConversationSettingsRowBase {
  model: string | null;
  updated_at: string;
}

interface SettingsRowWithContext<Context>
  extends ConversationSettingsRowBase {
  context: Context;
}

interface ConversationSettingsDocumentBase {
  model: string | null;
  updatedAt: string;
}

interface SettingsDocumentWithContext<Context>
  extends ConversationSettingsDocumentBase {
  context: Context;
}

export function settingsRowToDocument<Context>(
  row: SettingsRowWithContext<Context>
): SettingsDocumentWithContext<Context>;
export function settingsRowToDocument(
  row: ConversationSettingsRowBase
): ConversationSettingsDocumentBase;
export function settingsRowToDocument(
  row: ConversationSettingsRowBase & { context?: unknown }
): ConversationSettingsDocumentBase & { context?: unknown } {
  if ("context" in row) {
    return {
      model: row.model,
      context: row.context,
      updatedAt: row.updated_at,
    };
  }
  return {
    model: row.model,
    updatedAt: row.updated_at,
  };
}
