import { placeKindDefinition } from "./adventureKinds/placeKind";
import type {
  PlaysetLocationInput,
  PlaysetLocationTableRow,
} from "./_getRef";
import { updatePlaysetItem } from "./_playsetItemApi";

/**
 * Updates one playset location (#363) and returns the row as it now
 * stands. Only the fields given are sent; a name is trimmed and must
 * not be blank. Row-level security allows the update only on the
 * caller's own playsets, so anyone else's row comes back as a failed
 * read. Any failure throws and takes the usual generic message. The
 * kind's table, columns, reader, input mapper and messages come
 * from its definition (#810); the item helper stays the shared body.
 */
export const updatePlaysetLocation = updatePlaysetItem<
  { locationId: string } & PlaysetLocationInput,
  PlaysetLocationInput,
  PlaysetLocationTableRow
>(
  { ...placeKindDefinition, label: placeKindDefinition.labels.singular },
  (params) => params.locationId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
