import { loreKindDefinition } from "./adventureKinds/loreKind";
import { npcKindDefinition } from "./adventureKinds/npcKind";
import { placeKindDefinition } from "./adventureKinds/placeKind";
import { randomTableKindDefinition } from "./adventureKinds/randomTableKind";
import type { AdventureKindDefinition } from "./adventureKinds/kindDefinition";
import type {
  LoreDocumentItem,
  LoreFromDocumentContext,
  LoreToDocumentContext,
  PlaysetLoreInput,
  PlaysetLoreTableRow,
} from "./adventureKinds/loreKind";
import type {
  PlaysetRandomTableInput,
  PlaysetRandomTableTableRow,
  RandomTableDocumentItem,
  RandomTableToDocumentContext,
} from "./adventureKinds/randomTableKind";
import type {
  PlaceDocumentItem,
  PlaceFromDocumentContext,
  PlaceToDocumentContext,
} from "./adventureKinds/placeKind";
import type {
  NPCDocumentItem,
  NPCFromDocumentContext,
  NPCToDocumentContext,
} from "./adventureKinds/npcKind";
import type {
  PlaysetLocationInput,
  PlaysetLocationTableRow,
  PlaysetNPCInput,
  PlaysetNPCTableRow,
} from "./_getRef";

/**
 * The adventure kind definitions registry (#798): every adventure
 * content kind's definition, looked up by kind id and listed in
 * dependency order — a kind appears after any kind its fields
 * reference, so export and import can walk the list front to back.
 * Lore entries and random tables reference nothing yet; places
 * reference places (a parent, and the places a hex map cell names);
 * NPCs reference a place (where they were last seen); later
 * tickets add each kind as its own definition file plus one
 * line here.
 *
 * Free of React and of the store, so the prepare step and export
 * can use it.
 */

export type {
  AdventureKindDefinition,
  AdventureKindId,
  KindFieldReference,
  KindHiddenField,
} from "./adventureKinds/kindDefinition";
export type {
  LoreDocumentItem,
  LoreFromDocumentContext,
  LoreToDocumentContext,
} from "./adventureKinds/loreKind";
export type {
  RandomTableDocumentItem,
  RandomTableToDocumentContext,
} from "./adventureKinds/randomTableKind";
export type {
  PlaceDocumentItem,
  PlaceFromDocumentContext,
  PlaceToDocumentContext,
} from "./adventureKinds/placeKind";
export type {
  NPCDocumentItem,
  NPCFromDocumentContext,
  NPCToDocumentContext,
} from "./adventureKinds/npcKind";

/** Any one kind's definition, as the registry holds them. */
export type AnyAdventureKindDefinition =
  | AdventureKindDefinition<
      PlaysetLoreTableRow,
      PlaysetLoreInput,
      LoreDocumentItem,
      LoreToDocumentContext,
      LoreFromDocumentContext
    >
  | AdventureKindDefinition<
      PlaysetRandomTableTableRow,
      PlaysetRandomTableInput,
      RandomTableDocumentItem,
      RandomTableToDocumentContext,
      undefined
    >
  | AdventureKindDefinition<
      PlaysetLocationTableRow,
      PlaysetLocationInput,
      PlaceDocumentItem,
      PlaceToDocumentContext,
      PlaceFromDocumentContext
    >
  | AdventureKindDefinition<
      PlaysetNPCTableRow,
      PlaysetNPCInput,
      NPCDocumentItem,
      NPCToDocumentContext,
      NPCFromDocumentContext
    >;

/** Every adventure content kind's definition, in dependency order. */
export const adventureKindDefinitions: readonly AnyAdventureKindDefinition[] =
  [
    loreKindDefinition,
    randomTableKindDefinition,
    placeKindDefinition,
    npcKindDefinition,
  ];

/** The definition of the kind with this id, or undefined when the registry holds none. */
export function getAdventureKindDefinition(
  id: string
): AnyAdventureKindDefinition | undefined {
  return adventureKindDefinitions.find((kind) => kind.id === id);
}
