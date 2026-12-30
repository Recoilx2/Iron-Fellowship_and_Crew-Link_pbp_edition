import type {
  PlaysetLocationView,
  PlaysetLoreView,
} from "api-calls/playsets/_getRef";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import type {
  PlaysetLocationProposal,
  PlaysetLoreProposal,
  PlaysetProposalNotes,
} from "../../../../supabase/functions/shared/playsetProposals";
import {
  PLAYSET_LOCATION_GM_LABELS,
  storedGMDetailValues,
} from "../PlaysetBuilderPage/playsetProposalFieldLabels";

/** Both notes of one saved item as Markdown, the way export reads them. */
function notesOf(view: {
  publicNote: { content: Uint8Array | null } | undefined;
  gmOnlyNote: { content: Uint8Array | null } | undefined;
}): PlaysetProposalNotes | undefined {
  const notes: PlaysetProposalNotes = {};
  if (view.publicNote?.content) {
    const markdown = yjsUpdateToMarkdown(view.publicNote.content);
    if (markdown) notes.public = markdown;
  }
  if (view.gmOnlyNote?.content) {
    const markdown = yjsUpdateToMarkdown(view.gmOnlyNote.content);
    if (markdown) notes.gmOnly = markdown;
  }
  return Object.keys(notes).length > 0 ? notes : undefined;
}

/**
 * The proposal a location view opens its hand edit with (#744):
 * its name, its GM details (the stored snake-case columns back to
 * the proposal's camel-case fields, the `fields` record included)
 * and its notes as Markdown, converted the way export converts
 * stored note content so an edit opens showing the same Markdown
 * the page renders. Pictures, its map, map background and parent
 * place are not the form's to touch: an edit changes only the
 * fields the form shows, so they stay as they are.
 */
export function locationProposalOf(
  view: PlaysetLocationView
): PlaysetLocationProposal {
  const proposal: PlaysetLocationProposal = {
    kind: "location",
    name: view.location.name,
  };
  const gmValues = storedGMDetailValues(
    PLAYSET_LOCATION_GM_LABELS,
    view.gmDetails
  );
  const fields = view.gmDetails?.fields
    ? Object.fromEntries(
        Object.entries(view.gmDetails.fields).filter(
          ([, value]) => typeof value === "string" && value.length > 0
        )
      )
    : {};
  if (Object.keys(gmValues).length > 0 || Object.keys(fields).length > 0) {
    proposal.gmDetails = {
      ...gmValues,
      ...(Object.keys(fields).length > 0 ? { fields } : {}),
    } as NonNullable<PlaysetLocationProposal["gmDetails"]>;
  }
  const notes = notesOf(view);
  if (notes) {
    proposal.notes = notes;
  }
  return proposal;
}

/**
 * The proposal a lore view opens its hand edit with (#744): its
 * name and its notes as Markdown, converted the way export
 * converts stored note content. Pictures and tags are not the
 * form's to touch: an edit changes only the fields the form shows,
 * so they stay as they are.
 */
export function loreProposalOf(view: PlaysetLoreView): PlaysetLoreProposal {
  const proposal: PlaysetLoreProposal = {
    kind: "lore",
    name: view.lore.name,
  };
  const notes = notesOf(view);
  if (notes) {
    proposal.notes = notes;
  }
  return proposal;
}
