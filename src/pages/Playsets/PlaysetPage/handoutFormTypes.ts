/**
 * The handout form's public shapes (#841): what the form shows and what
 * it hands its save adapter, so the adventure page and (later) a
 * campaign's copy and the library picker's picture field share one
 * form without sharing a store.
 */

/** One handout as the form opens it. */
export interface HandoutFormHandout {
  /** The id the save writes under: picked when the form opened. */
  id: string;
  title: string;
  /** The handout's Markdown; players read it when it reaches them. */
  text: string;
  /**
   * The library picture the handout shows, if any. The picture field
   * comes with the library picker ticket; until then the form only
   * counts a stored picture, which its saves leave as it stands.
   */
  pictureId: string | null;
  /** Hidden from players until revealed (the row's sharing flag, inverted). */
  hidden: boolean;
}

/** What the form hands its save adapter. */
export interface HandoutFormDraft {
  id: string;
  title: string;
  text: string;
  hidden: boolean;
}

/**
 * Where the form saves: the adventure's adapter today, a campaign's
 * copy later. A rejection leaves the form open, showing the generic
 * message with its reference.
 */
export interface HandoutFormAdapter {
  save: (draft: HandoutFormDraft) => Promise<void>;
}
