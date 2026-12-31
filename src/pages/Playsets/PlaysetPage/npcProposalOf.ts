import type { PlaysetNPCView } from "api-calls/playsets/_getRef";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  PLAYSET_NPC_RANKS,
  type PlaysetNPCProposal,
  type PlaysetNPCRank,
} from "../../../../supabase/functions/shared/playsetProposals";
import {
  PLAYSET_NPC_GM_LABELS,
  storedGMDetailValues,
} from "../PlaysetBuilderPage/playsetProposalFieldLabels";

/**
 * The proposal an NPC view opens its hand edit with (#743): its
 * name, rank, voice and GM details (the stored snake-case columns
 * back to the proposal's camel-case fields), and its notes as
 * Markdown, converted the way export converts stored note content
 * so an edit opens showing the same Markdown the page renders.
 * Pictures are not the form's to touch: an edit changes only the
 * fields the form shows, so they stay as they are.
 */
export function npcProposalOf(view: PlaysetNPCView): PlaysetNPCProposal {
  const proposal: PlaysetNPCProposal = {
    kind: "npc",
    name: view.npc.name,
  };
  if (view.npc.voice) {
    proposal.voice = view.npc.voice;
  }
  if (
    view.npc.rank &&
    (PLAYSET_NPC_RANKS as readonly string[]).includes(view.npc.rank)
  ) {
    proposal.rank = view.npc.rank as PlaysetNPCRank;
  }
  const gmValues = storedGMDetailValues(PLAYSET_NPC_GM_LABELS, view.gmDetails);
  if (Object.keys(gmValues).length > 0) {
    proposal.gmDetails =
      gmValues as NonNullable<PlaysetNPCProposal["gmDetails"]>;
  }
  const notes: NonNullable<PlaysetNPCProposal["notes"]> = {};
  if (view.publicNote?.content) {
    const markdown = yjsUpdateToMarkdown(view.publicNote.content);
    if (markdown) notes.public = markdown;
  }
  if (view.gmOnlyNote?.content) {
    const markdown = yjsUpdateToMarkdown(view.gmOnlyNote.content);
    if (markdown) notes.gmOnly = markdown;
  }
  if (Object.keys(notes).length > 0) {
    proposal.notes = notes;
  }
  return proposal;
}
