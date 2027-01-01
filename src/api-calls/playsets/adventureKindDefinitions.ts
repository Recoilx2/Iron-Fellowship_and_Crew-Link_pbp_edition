import { chapterKindDefinition } from "./adventureKinds/chapterKind";
import { handoutKindDefinition } from "./adventureKinds/handoutKind";
import { loreKindDefinition } from "./adventureKinds/loreKind";
import { npcKindDefinition } from "./adventureKinds/npcKind";
import { pictureKindDefinition } from "./adventureKinds/pictureKind";
import { placeKindDefinition } from "./adventureKinds/placeKind";
import { randomTableKindDefinition } from "./adventureKinds/randomTableKind";
import { sceneKindDefinition } from "./adventureKinds/sceneKind";
import { threatKindDefinition } from "./adventureKinds/threatKind";
import type { AdventureKindDefinition } from "./adventureKinds/kindDefinition";
import type {
  ChapterDocumentItem,
  ChapterFromDocumentContext,
  ChapterToDocumentContext,
  PlaysetChapterInput,
  PlaysetChapterTableRow,
} from "./adventureKinds/chapterKind";
import type {
  HandoutDocumentItem,
  HandoutFromDocumentContext,
  HandoutToDocumentContext,
  PlaysetHandoutInput,
  PlaysetHandoutTableRow,
} from "./adventureKinds/handoutKind";
import type {
  LoreDocumentItem,
  LoreFromDocumentContext,
  LoreToDocumentContext,
  PlaysetLoreInput,
  PlaysetLoreTableRow,
} from "./adventureKinds/loreKind";
import type {
  PictureDocumentItem,
  PictureToDocumentContext,
  PlaysetPictureInput,
  PlaysetPictureTableRow,
} from "./adventureKinds/pictureKind";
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
  PlaysetSceneInput,
  PlaysetSceneTableRow,
  SceneDocumentItem,
  SceneFromDocumentContext,
  SceneToDocumentContext,
} from "./adventureKinds/sceneKind";
import type {
  PlaysetThreatInput,
  PlaysetThreatTableRow,
  ThreatDocumentItem,
  ThreatToDocumentContext,
} from "./adventureKinds/threatKind";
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
 * That order is the start function's copy steps (#799): pictures
 * (10), places (20), NPCs (30), lore (40), tables (50), handouts
 * (60), threats (70), chapters (80), scenes (90). Pictures therefore
 * come first, since places, NPCs, lore, handouts, threats and scenes
 * all name them; scenes come last, since they name NPCs, places,
 * handouts, threats and pictures. Chapters and scenes are always
 * GM-only and scenes nest inside their chapter, so neither has a
 * hidden flag.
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
export type {
  HandoutDocumentItem,
  HandoutFromDocumentContext,
  HandoutToDocumentContext,
} from "./adventureKinds/handoutKind";
export type {
  ThreatDocumentItem,
  ThreatToDocumentContext,
} from "./adventureKinds/threatKind";
export type {
  ChapterDocumentItem,
  ChapterFromDocumentContext,
  ChapterToDocumentContext,
} from "./adventureKinds/chapterKind";
export type {
  SceneDocumentItem,
  SceneFromDocumentContext,
  SceneToDocumentContext,
} from "./adventureKinds/sceneKind";
export type {
  PictureDocumentItem,
  PictureToDocumentContext,
} from "./adventureKinds/pictureKind";

/** Any one kind's definition, as the registry holds them. */
export type AnyAdventureKindDefinition =
  | AdventureKindDefinition<
      PlaysetPictureTableRow,
      PlaysetPictureInput,
      PictureDocumentItem,
      PictureToDocumentContext,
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
    >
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
      PlaysetThreatTableRow,
      PlaysetThreatInput,
      ThreatDocumentItem,
      ThreatToDocumentContext,
      undefined
    >
  | AdventureKindDefinition<
      PlaysetHandoutTableRow,
      PlaysetHandoutInput,
      HandoutDocumentItem,
      HandoutToDocumentContext,
      HandoutFromDocumentContext
    >
  | AdventureKindDefinition<
      PlaysetChapterTableRow,
      PlaysetChapterInput,
      ChapterDocumentItem,
      ChapterToDocumentContext,
      ChapterFromDocumentContext
    >
  | AdventureKindDefinition<
      PlaysetSceneTableRow,
      PlaysetSceneInput,
      SceneDocumentItem,
      SceneToDocumentContext,
      SceneFromDocumentContext
    >;

/** Every adventure content kind's definition, in dependency order. */
export const adventureKindDefinitions: readonly AnyAdventureKindDefinition[] =
  [
    pictureKindDefinition,
    placeKindDefinition,
    npcKindDefinition,
    loreKindDefinition,
    randomTableKindDefinition,
    handoutKindDefinition,
    threatKindDefinition,
    chapterKindDefinition,
    sceneKindDefinition,
  ];

/** The definition of the kind with this id, or undefined when the registry holds none. */
export function getAdventureKindDefinition(
  id: string
): AnyAdventureKindDefinition | undefined {
  return adventureKindDefinitions.find((kind) => kind.id === id);
}
