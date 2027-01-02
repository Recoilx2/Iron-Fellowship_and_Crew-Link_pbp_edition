/**
 * Two stories edited at once (#839): an adventure's creators can have
 * the same chapter or scene open, and one of them saves or reorders
 * while the other holds a page from before. The writes that notice this
 * raise one of these two, so the surface that holds the form or the
 * list tells the creator plainly what happened instead of the generic
 * failure sentence, and nothing they typed is lost:
 *
 * - `EditedElsewhereError`: the row the form was editing is gone, so
 *   someone else deleted it. The form keeps every field on screen.
 * - `ChangedElsewhereError`: the list the caller was moving rows in is
 *   not the list the database holds any more, so the caller reloads it.
 *
 * Both are thrown by the adventure's chapter and scene calls, and
 * caught by the one chapter and scene form and by the Story section.
 * Each carries the plain sentence its surface would say for itself, so
 * a surface that shows the error's message and one that says its own
 * agree on the wording.
 */

/** The row a form was editing is gone: someone else deleted it. */
export class EditedElsewhereError extends Error {
  constructor(
    message = "This was deleted by someone else while you were editing it."
  ) {
    super(message);
    this.name = "EditedElsewhereError";
  }
}

/** The list a caller was moving rows in changed under it: reload before writing. */
export class ChangedElsewhereError extends Error {
  constructor(message = "Someone else changed this list while you had it open.") {
    super(message);
    this.name = "ChangedElsewhereError";
  }
}
