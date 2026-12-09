import { getSupabaseClient } from "config/supabase.config";
import { Unsubscribe as PlainUnsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRowsDeferred,
} from "api-calls/realtime/listenToRows";
import { campaignBroadcastBindings } from "api-calls/realtime/sharedTopics";
import {
  noteDocumentStore,
  worldNoteRef,
} from "api-calls/notes/noteDocument";
import {
  campaignIdsForItem,
  constructWorldNoteRowChannelName,
  kindToColumn,
  WORLD_NOTES_TABLE,
  type WorldNoteItemKind,
  type WorldNoteRow,
} from "api-calls/world/worldNotes";

/**
 * Follows one side (public or GM-only) of one world item's notes through
 * the Note document module's saved-copy follower (ticket #427), tracking
 * the note row itself so notes created after subscribing still arrive.
 * Emits bytes, or undefined when the note has no saved content yet.
 */
export function listenToWorldItemNotes(
  kind: WorldNoteItemKind,
  itemId: string,
  gmOnly: boolean,
  onNotes: (notes: Uint8Array | undefined) => void,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onError: (error: any) => void,
  isGM = false
): PlainUnsubscribe {
  const client = getSupabaseClient();
  let contentUnsubscribe: PlainUnsubscribe | undefined;
  let currentNoteId: string | undefined;

  const rowsUnsubscribe = listenToRowsDeferred<WorldNoteRow>(
    async () => ({
      client,
      channelName: constructWorldNoteRowChannelName(kind, itemId, gmOnly),
      bindings: [
        ...(
          await campaignIdsForItem(client, kind, itemId)
        ).flatMap((campaignId) =>
          campaignBroadcastBindings<WorldNoteRow>(campaignId, "world", () =>
            broadcastRowsBinding<WorldNoteRow>({
              table: WORLD_NOTES_TABLE,
              getKey: (row) => row.id,
            }),
            isGM
          )
        ),
      ],
      fetchRows: async () => {
        const { data, error } = await client
          .from(WORLD_NOTES_TABLE)
          .select("*")
          .eq(kindToColumn[kind], itemId);
        if (error) {
          throw error;
        }
        return (data ?? []) as unknown as WorldNoteRow[];
      },
      getKey: (row: WorldNoteRow) => row.id,
      getUpdatedAt: (row: WorldNoteRow) => row.updated_at,
      onRows: (rows: WorldNoteRow[]) => {
        const note = rows.find((row) => row.gm_only === gmOnly);
        if (note?.id === currentNoteId) {
          return;
        }
        contentUnsubscribe?.();
        contentUnsubscribe = undefined;
        currentNoteId = note?.id;
        if (!currentNoteId) {
          onNotes(undefined);
          return;
        }
        contentUnsubscribe = noteDocumentStore.followSavedBytes(
          worldNoteRef(currentNoteId),
          onNotes,
          onError,
          { isGM }
        );
      },
      onError,
    }),
    onError
  );

  return () => {
    rowsUnsubscribe();
    contentUnsubscribe?.();
  };
}
