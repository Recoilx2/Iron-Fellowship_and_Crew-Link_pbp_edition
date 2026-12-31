/**
 * The adventure document (#807): the one in-memory shape every way an
 * adventure arrives is turned into before anything is checked against
 * the package rules or written — the package reader now, Spec 3's
 * "Break it down" drafts and outside route later. It mirrors the
 * manifest's content model in `docs/adventure-package.md` sections
 * 5.1 to 5.10, with the format's defaults already filled in (hidden
 * items, GM-only tables, a dangerous threat rank, a d100, empty
 * strings and lists), so later steps read what the format promises
 * instead of re-applying defaults.
 *
 * Pure types, no code: shared between the browser and the server
 * functions and importable by plain Node (relative `.ts` imports,
 * erasable types only).
 */

/**
 * A reference to another item: its package key (a string, as packages
 * write it), or `{ id }` for an item already stored in the adventure.
 * Packages never use the id form and the schema refuses it, but
 * Spec 3's drafts build documents that link existing NPCs and library
 * pictures this way.
 */
export type AdventureReference = string | { id: string };

/** An item's rank, NPCs and threats alike (format section 5.5). */
export type AdventureRank =
  | "troublesome"
  | "dangerous"
  | "formidable"
  | "extreme"
  | "epic";

/** What a library picture is for filtering and suggestions (5.3). */
export type PictureKind =
  | "map"
  | "portrait"
  | "handout"
  | "lore"
  | "scene"
  | "other";

/** The ruleset an adventure suggests for its campaigns (5.1). */
export interface SuggestedRulesetDocument {
  id?: string;
  name?: string;
}

/** The adventure's content filter (5.1). */
export interface ContentFilterDocument {
  presetId?: string;
  lines: string[];
}

/** The adventure itself (5.1). */
export interface AdventureHeaderDocument {
  name: string;
  description: string;
  introduction: string;
  suggestedRuleset?: SuggestedRulesetDocument;
  useSettingTruths: boolean;
  contentFilter?: ContentFilterDocument;
}

/** A source book (5.2); its text is read from `file` by later steps. */
export interface BookDocument {
  key: string;
  title: string;
  file: string;
}

/** A picture in the library (5.3). */
export interface PictureDocument {
  key: string;
  file: string;
  caption: string;
  tags: string[];
  kind: PictureKind;
  hidden: boolean;
}

/** One populated hex-map cell (5.4). */
export interface HexCellDocument {
  row: number;
  col: number;
  type?: "location" | "path";
  color?: string;
  places: AdventureReference[];
}

/** A place's hex map (5.4); fields left out stay out. */
export interface HexMapDocument {
  rows?: number;
  cols?: number;
  hexSize?: number;
  background?: AdventureReference;
  backgroundFit?: "contain" | "cover";
  strokeColor?: "light" | "dark";
  shown?: boolean;
  cells: HexCellDocument[];
}

/** A place (5.4). `app` carries app-only values the app writes back. */
export interface PlaceDocument {
  key: string;
  name: string;
  parent?: AdventureReference;
  description: string;
  gmNotes: string;
  descriptor: string;
  trouble: string;
  features: string;
  pictures: AdventureReference[];
  hexMap?: HexMapDocument;
  hidden: boolean;
  app?: Record<string, unknown>;
}

/** An NPC (5.5). `rank` has no format default, so it stays optional. */
export interface NpcDocument {
  key: string;
  name: string;
  rank?: AdventureRank;
  role: string;
  wants: string;
  voice: string;
  pronouns: string;
  species: string;
  callsign: string;
  descriptor: string;
  disposition: string;
  activity: string;
  firstLook: string;
  revealedAspect: string;
  lastSeenAt?: AdventureReference;
  description: string;
  gmNotes: string;
  pictures: AdventureReference[];
  hidden: boolean;
  app?: Record<string, unknown>;
}

/** A lore entry (5.6). */
export interface LoreDocument {
  key: string;
  name: string;
  tags: string[];
  text: string;
  gmNotes: string;
  pictures: AdventureReference[];
  hidden: boolean;
  app?: Record<string, unknown>;
}

/** One numbered range of a random table (5.7). */
export interface TableRowDocument {
  low: number;
  high: number;
  result: string;
}

/** A random table (5.7). */
export interface TableDocument {
  key: string;
  name: string;
  die: number;
  gmOnly: boolean;
  rows: TableRowDocument[];
}

/** A player-facing handout (5.8). */
export interface HandoutDocument {
  key: string;
  title: string;
  text: string;
  picture?: AdventureReference;
  hidden: boolean;
}

/** A threat with its menace track (5.9). */
export interface ThreatDocument {
  key: string;
  name: string;
  rank: AdventureRank;
  goal: string;
  description: string;
  whenFull: string;
  notes: string;
  menaceTicks: number;
  pictures: AdventureReference[];
  hidden: boolean;
}

/** What follows each way a scene can turn out (5.10). */
export interface SceneOutcomesDocument {
  win: string;
  lose: string;
  skip: string;
}

/** The source passage a scene was written from (5.10). */
export interface PassageDocument {
  book?: AdventureReference;
  section: string;
}

/** A scene (5.10); every scene is GM-only. */
export interface SceneDocument {
  key: string;
  title: string;
  opening: string;
  stakes: string;
  intent: string;
  outcomes?: SceneOutcomesDocument;
  npcs: AdventureReference[];
  places: AdventureReference[];
  handouts: AdventureReference[];
  threats: AdventureReference[];
  pictures: AdventureReference[];
  passage?: PassageDocument;
  notes: string;
}

/** A chapter holding its scenes in story order (5.10). */
export interface ChapterDocument {
  key: string;
  title: string;
  summary: string;
  scenes: SceneDocument[];
}

/**
 * The whole adventure document: the manifest's content model with the
 * format's defaults filled in. `filePaths` and the books' and
 * pictures' contents are not part of it — later reader steps check
 * them against this.
 */
export interface AdventureDocument {
  formatVersion: 1;
  generator?: string;
  adventure: AdventureHeaderDocument;
  books: BookDocument[];
  pictures: PictureDocument[];
  places: PlaceDocument[];
  npcs: NpcDocument[];
  lore: LoreDocument[];
  tables: TableDocument[];
  handouts: HandoutDocument[];
  threats: ThreatDocument[];
  chapters: ChapterDocument[];
}
