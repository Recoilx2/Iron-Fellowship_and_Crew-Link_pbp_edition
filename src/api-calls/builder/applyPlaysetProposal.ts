import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { encodeNoteContent } from "api-calls/notes/noteContent";
import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import type {
  PlaysetIntroductionProposal,
  PlaysetLocationProposal,
  PlaysetLoreProposal,
  PlaysetNPCProposal,
  PlaysetPlotStepProposal,
  PlaysetRandomTableProposal,
} from "../../../supabase/functions/shared/playsetProposals";

/**
 * One playset item as the apply call sends it (#379, #380): the
 * checked proposal (#378, #393) the creator is applying, in
 * Markdown. A location may also name its parent location
 * (`parentLocationId`); the database refuses a parent from another
 * playset, writing nothing. A random table, plot step or
 * introduction proposal carries no notes, as the stored items have
 * none: the database adds the table, appends the step last, or
 * replaces the playset's introduction (decision #397).
 */
export type PlaysetProposalApplyItem =
  | PlaysetNPCProposal
  | (PlaysetLocationProposal & { parentLocationId?: string | null })
  | PlaysetLoreProposal
  | PlaysetRandomTableProposal
  | PlaysetPlotStepProposal
  | PlaysetIntroductionProposal;

/** One note's Markdown converted to its stored base64 Yjs content. */
function noteContentOf(markdown: string | undefined): string {
  return encodeNoteContent(markdownToYjsUpdate(markdown ?? ""));
}

/**
 * The item JSON `apply_playset_proposal` writes: the proposal's own
 * fields, with its public and GM-only Markdown notes converted to
 * base64 Yjs note contents (#484; decision #388 -- one public and
 * one GM-only note per item, as on the world side). A side the
 * proposal carried no note for converts from empty Markdown, so
 * both notes always have content to hold.
 */
function itemOf(item: PlaysetProposalApplyItem): Record<string, unknown> {
  if (item.kind === "random-table") {
    return {
      kind: item.kind,
      name: item.name,
      dieSize: item.dieSize ?? null,
      rows: item.rows,
    };
  }
  if (item.kind === "plot-step") {
    return {
      kind: item.kind,
      title: item.title,
      summary: item.summary ?? null,
      details: item.details ?? null,
    };
  }
  if (item.kind === "introduction") {
    return { kind: item.kind, introduction: item.introduction };
  }
  const notes = {
    publicContent: noteContentOf(item.notes?.public),
    gmOnlyContent: noteContentOf(item.notes?.gmOnly),
  };
  if (item.kind === "npc") {
    return {
      kind: item.kind,
      name: item.name,
      voice: item.voice ?? null,
      gmDetails: item.gmDetails ?? null,
      notes,
    };
  }
  if (item.kind === "location") {
    return {
      kind: item.kind,
      name: item.name,
      parentLocationId: item.parentLocationId ?? null,
      gmDetails: item.gmDetails ?? null,
      notes,
    };
  }
  return { kind: item.kind, name: item.name, notes };
}

/**
 * Applies one pending playset proposal (#379, #380; decision
 * #330's pattern): the proposal's Markdown notes are converted to
 * Yjs note content here, at the data layer's edge, and the
 * creator-only database function `apply_playset_proposal` then
 * writes the item (its GM details, both notes and their contents
 * where the kind carries them), and marks the proposal applied
 * -- all in one transaction. The function checks
 * the caller itself: it refuses anyone but the playset's creator, a
 * message that is not a pending proposal in the caller's
 * conversation on this playset, and any item shape it cannot write
 * (a location whose parent belongs to another playset, say), and
 * every refusal writes nothing and leaves the proposal pending.
 * The rejection carries the database error so callers show its
 * message on the card.
 */
export const applyPlaysetProposal = createApiFunction<
  { proposalMessageId: string; item: PlaysetProposalApplyItem },
  { itemId: string; itemKind: string }
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc(
    "apply_playset_proposal",
    {
      p_proposal_message_id: params.proposalMessageId,
      p_item: itemOf(params.item),
    }
  );
  if (error) {
    throw error;
  }
  const rows = (Array.isArray(data) ? data : []) as Array<{
    item_id?: unknown;
    item_kind?: unknown;
  }>;
  const row = rows[0];
  if (
    !row ||
    typeof row.item_id !== "string" ||
    typeof row.item_kind !== "string"
  ) {
    throw new Error(
      "The proposal was applied but no created item was returned."
    );
  }
  return { itemId: row.item_id, itemKind: row.item_kind };
}, "Failed to apply the proposal to the playset.");
