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
 * text starts "E2E " and is not one of the caller's own, reads the text,
 * and puts the rows back, all in one synchronous step so the page (and
 * React's view of it) is left as it was. Nothing else is hidden: an
 * alert, a heading or any other text of the app stays in the read.
 *
 * Self-contained on purpose: `page.evaluate` sends this function's
 * source to the browser, so it may use nothing from this module.
 * `read` is a seam for the unit test (jsdom has no `innerText`).
 */
export function readTextWithoutOtherSpecsRows(
  own: string[],
  read: (body: HTMLElement) => string = (body) => body.innerText
): string {
  const hidden: Array<[HTMLElement, string]> = [];
  try {
    document
      .querySelectorAll<HTMLElement>('li, label, [role="listitem"]')
      .forEach((row) => {
        const words = (row.textContent ?? "").trim();
        if (!words.startsWith("E2E ")) return;
        if (own.some((name) => name && words.includes(name))) return;
        hidden.push([row, row.style.display]);
        row.style.display = "none";
      });
    return read(document.body);
  } finally {
    for (const [row, display] of hidden) row.style.display = display;
  }
}
