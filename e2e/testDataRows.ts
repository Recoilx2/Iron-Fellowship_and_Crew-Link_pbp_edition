/**
 * Reads a page's visible text without the rows other specs put there
 * (ticket #1380).
 *
 * Specs run in parallel on one stack copy, and some lists show every
 * person's rows: the Adventures list shows the adventures other GMs
 * share, the new-campaign chooser lists them as cards. Every row a spec
 * creates is named "E2E ...". A check that reads a whole screen for the
 * app's wording (the journey's "no Guide, no playset" check) must not
 * trip on another spec's row, so this hides each list row or card whose
 * text starts "E2E " and is not one of the caller's own, together with
 * the note the chooser puts right after a card ("X suggests Y."), reads
 * the text, and puts everything back, all in one synchronous step so the
 * page (and React's view of it) is left as it was.
 *
 * Only innermost rows count: a row that holds another row (an outer list
 * item around a nested list) is never hidden, because its text starting
 * "E2E " says nothing about the rows inside it, and hiding it would hide
 * the app's own wording there. Nothing else is hidden: a heading, an
 * alert not attached to another spec's card, or any other text of the
 * app stays in the read.
 *
 * Self-contained on purpose: `page.evaluate` sends this function's
 * source to the browser, so it may use nothing from this module.
 * `read` is a seam for the unit test (jsdom has no `innerText`).
 */
export function readTextWithoutOtherSpecsRows(
  own: string[],
  read: (body: HTMLElement) => string = (body) => body.innerText
): string {
  const rowSelector = 'li, label, [role="listitem"]';
  const hidden: Array<[HTMLElement, string]> = [];
  const hide = (element: HTMLElement) => {
    hidden.push([element, element.style.display]);
    element.style.display = "none";
  };
  try {
    document.querySelectorAll<HTMLElement>(rowSelector).forEach((row) => {
      if (row.querySelector(rowSelector)) return;
      const words = (row.textContent ?? "").trim();
      if (!words.startsWith("E2E ")) return;
      if (own.some((name) => name && words.includes(name))) return;
      hide(row);
      const note = row.nextElementSibling;
      if (note instanceof HTMLElement && note.classList.contains("MuiAlert-root")) {
        hide(note);
      }
    });
    return read(document.body);
  } finally {
    for (const [element, display] of hidden) element.style.display = display;
  }
}
