/**
 * The shape of one adventure content kind's definition (#798): the
 * one place that names the kind's id and labels, its adventure
 * (playset) and world tables and the columns each reads, how a row
 * reads and how an input becomes columns, how a row (with its
 * notes, where the kind has them) maps to and from the adventure
 * package document item (`docs/adventure-package.md`), which fields
 * reference other kinds, which field holds pictures, and the hidden
 * flag. Export, the package prepare step, listing on the adventure
 * page and the save adapters behind the hand editors read this
 * instead of restating the kind per call site.
 *
 * Free of React and of the store, so the prepare step and export
 * can use it. Each kind is its own definition file beside this one,
 * plus one line in the registry (`adventureKindDefinitions.ts`).
 */

/** The id of an adventure content kind, as proposals name it. */
export type AdventureKindId =
  | "picture"
  | "place"
  | "npc"
  | "lore"
  | "random-table"
  | "handout"
  | "threat"
  | "chapter"
  | "scene";

/** A field that references another kind: by id in rows, by key in the document item. */
export interface KindFieldReference {
  /** The document item's field holding the other kind's key. */
  documentField: string;
  /** The row column holding the other kind's id. */
  rowField: string;
  /** The kind the field references. */
  targetKind: AdventureKindId;
}

/**
 * The kind's hidden flag: the row's `shared_with_players`, the
 * inverse of the document's flag — `hidden` for most kinds,
 * `gmOnly` for random tables. Chapters and scenes have no sharing
 * flag (they are always GM-only) and leave it out.
 */
export interface KindHiddenField {
  rowField: "shared_with_players";
  documentField: "hidden" | "gmOnly";
}

/** One adventure content kind's definition. */
export interface AdventureKindDefinition<
  Row,
  Input,
  DocumentItem,
  ToDocumentContext,
  FromDocumentContext,
> {
  id: AdventureKindId;
  /** Singular and plural labels, for messages such as "Failed to create playset lore entry." */
  labels: { singular: string; plural: string };
  /**
   * The list this kind's items sit in within the package manifest.
   * Kinds whose items nest inside another kind's list (scenes, inside
   * their chapter) leave it out.
   */
  documentList?: string;
  /** The adventure (playset) table every read and write names. */
  table: string;
  /** The adventure table's columns every read selects. */
  columns: string;
  /** The world table mirroring the adventure one. */
  worldTable: string;
  /** The world table's columns. */
  worldColumns: string;
  /** How a raw adventure row reads, or undefined when it is not shaped like one. */
  readRow: (value: unknown) => Row | undefined;
  /** How one input becomes adventure table columns; fields left undefined stay unsent. */
  inputToColumns: (input: Input) => Record<string, unknown>;
  createFailure: string;
  updateFailure: string;
  deleteFailure: string;
  notFoundMessage: string;
  /** Fields referencing other kinds, by id in rows and by key in the document. */
  references: readonly KindFieldReference[];
  /** The row column holding the kind's picture filenames, where it has pictures. */
  pictureRowField?: string;
  /** The sharing flag and its document inverse, where the kind has one. */
  hiddenField?: KindHiddenField;
  /** The notes-table column naming this kind's items, where the kind has notes. */
  noteParentColumn?: string;
  /** How a row (with its notes and picture keys, where the kind has them) maps to its document item. */
  toDocumentItem: (context: ToDocumentContext) => DocumentItem;
  /**
   * How a document item maps back to adventure table columns, with
   * the picture filenames its picture keys resolved to, where the
   * kind has pictures.
   */
  fromDocumentItem: (
    item: DocumentItem,
    context?: FromDocumentContext
  ) => Record<string, unknown>;
  /**
   * Where the kind has notes: a document item's notes back to the
   * stored note contents the row's notes hold (public and GM-only),
   * converted with the existing Markdown converters.
   */
  documentItemToNoteContents?: (item: DocumentItem) => {
    publicNoteContent: Uint8Array;
    gmNoteContent: Uint8Array;
  };
}
