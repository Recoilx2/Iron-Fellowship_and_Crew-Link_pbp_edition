import { npcKindDefinition } from "./adventureKinds/npcKind";
import type {
  PlaysetNPCInput,
  PlaysetNPCTableRow,
} from "./_getRef";
import { updatePlaysetItem } from "./_playsetItemApi";

/**
 * Updates one playset NPC (#364) and returns the row as it now stands.
 * Only the fields given are sent; a name is trimmed and must not be
 * blank. Row-level security allows the update only on the caller's own
 * playsets, so anyone else's row comes back as a failed read, and the
 * database refuses a last location from another playset. Any failure
 * throws and takes the usual generic message. The kind's table,
 * columns, reader, input mapper and messages come from its definition
 * (#882); the item helper stays the shared body.
 */
export const updatePlaysetNPC = updatePlaysetItem<
  { npcId: string } & PlaysetNPCInput,
  PlaysetNPCInput,
  PlaysetNPCTableRow
>(
  { ...npcKindDefinition, label: npcKindDefinition.labels.singular },
  (params) => params.npcId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
