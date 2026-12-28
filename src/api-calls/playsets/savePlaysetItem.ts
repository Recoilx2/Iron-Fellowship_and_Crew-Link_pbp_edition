import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  storedPlaysetProposalItem,
  type PlaysetProposalApplyItem,
} from "api-calls/builder/applyPlaysetProposal";
import type {
  PlaysetLocationProposal,
  PlaysetLoreProposal,
  PlaysetNPCProposal,
  PlaysetRandomTableProposal,
} from "../../../supabase/functions/shared/playsetProposals";

/**
 * One adventure item as a hand save carries it (#771): a proposal
 * item in Markdown, plus the uuid the form chose when it opened
 * (`id`) and whether the item is shared with players
 * (`sharedWithPlayers`). A location also names its parent place
 * (`parentLocationId`) when the form carries one; on an edit the
 * database leaves the stored parent, map, map background and
 * pictures alone. Saving again with the same `id` updates that
 * one item instead of adding a copy.
 */
export type PlaysetItemSaveItem =
  | (PlaysetNPCProposal & { id: string; sharedWithPlayers: boolean })
  | (PlaysetLocationProposal & {
      id: string;
      sharedWithPlayers: boolean;
      parentLocationId?: string | null;
    })
  | (PlaysetLoreProposal & { id: string; sharedWithPlayers: boolean })
  | (PlaysetRandomTableProposal & {
      id: string;
      sharedWithPlayers: boolean;
    });

/**
 * The item JSON `save_playset_item` writes: the shared stored
 * item the builder's apply sends (`storedPlaysetProposalItem` --
 * its Markdown notes converted by the same converter, as
 * adventure notes have no live session to save through), with
 * the hand fields -- the form-chosen id and the sharing flag --
 * riding on it for every kind.
 */
function storedSaveItemOf(item: PlaysetItemSaveItem): Record<string, unknown> {
  const { id, sharedWithPlayers, ...proposalItem } = item;
  return storedPlaysetProposalItem(
    proposalItem as PlaysetProposalApplyItem,
    { id, sharedWithPlayers }
  );
}

/**
 * Saves one adventure item by hand (#771): the notes' Markdown is
 * converted to stored note content here, at the data layer's
 * edge, and the creator-only database function `save_playset_item`
 * then writes the item (under the given id, updating the same
 * kind with that id in this adventure), its GM details and its
 * notes -- all in one transaction, so a refusal writes nothing
 * and a repeat save makes no copy. The function checks the caller
 * itself: it refuses anyone but the adventure's creator, an id
 * belonging to another adventure or another kind, and any item
 * shape it cannot write, naming the problem. The rejection
 * carries the database error so the form can show its message.
 */
export const savePlaysetItem = createApiFunction<
  { playsetId: string; item: PlaysetItemSaveItem },
  { itemId: string; itemKind: string }
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc("save_playset_item", {
    p_playset_id: params.playsetId,
    p_item: storedSaveItemOf(params.item),
  });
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
    throw new Error("The playset item was saved but no saved item was returned.");
  }
  return { itemId: row.item_id, itemKind: row.item_kind };
}, "Failed to save the playset item to the playset.");
