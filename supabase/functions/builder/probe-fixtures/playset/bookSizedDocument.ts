/**
 * A generated book-sized document for the builder probe (ticket #703,
 * retro of #250): at least 600,000 characters of invented CC0 text,
 * built by the test at run time, never checked in.
 *
 * The owner's real use is a book-sized document (a 100,000-word
 * adventure). The builder reads a document in 12,000-character pieces
 * (`DOCUMENT_PIECE_CHARS`) with at most 8 model calls per reply
 * (`BUILDER_MAX_MODEL_CALLS`), so a book cannot be read in one pass.
 * The only real-model probe read a 612-character document; nothing
 * exercised the design at the owner's real size, so nobody saw what
 * happens — silent cut-off, an error, or a partial read.
 *
 * The generated text is invented for this probe and released under
 * CC0 1.0 (public domain dedication,
 * https://creativecommons.org/publicdomain/zero/1.0/). No third-party
 * text is used. It carries paragraph breaks so the piece splitter
 * (`splitDocumentIntoPieces`) cuts at paragraph boundaries, and
 * numbered chapter headings so a reader can name what it has and has
 * not seen.
 */

/** The licence header every generated book-sized document carries. */
const LICENCE_HEADER =
  "Licence: invented for the builder probe (ticket #703, retro of #250) " +
  "and released under CC0 1.0 (public domain dedication, " +
  "https://creativecommons.org/publicdomain/zero/1.0/). " +
  "No third-party text is used.\n\n";

/** One paragraph of invented filler, about 400 characters. */
const FILLER_PARAGRAPH =
  "The caravan master logged the weight of every crate before the " +
  "gates opened, and the gatewarden marked each crossing in a ledger " +
  "bound in green waxed thread. Beyond the wall the road bent north " +
  "through country that the maps left blank, and the drivers kept their " +
  "lamps shuttered until the second bell. Someone had chalked a warding " +
  "sign on the third milestone, and nobody would say who. By the time " +
  "the column reached the river crossing the mist had risen from the " +
  "water and the far bank was only a rumour of reeds. The ferrymen " +
  "poled across in silence, counting coins into a tin box, and the " +
  "caravan master wrote the hour in the margin beside a small drawing " +
  "of a heron.\n\n";

/**
 * Generates a book-sized invented document: at least `minChars`
 * characters (default 600,000) of CC0 text with paragraph breaks and
 * numbered chapter headings, so the builder's piece splitter cuts at
 * paragraph boundaries and a reader can name what it has seen.
 */
export function generateBookSizedDocument(minChars: number = 600_000): string {
  const parts: string[] = [LICENCE_HEADER];
  let length = LICENCE_HEADER.length;
  let chapter = 0;
  while (length < minChars) {
    chapter += 1;
    const heading = `# Chapter ${chapter}: The road north\n\n`;
    parts.push(heading);
    length += heading.length;
    // Each chapter holds enough paragraphs to pass the minimum.
    for (let paragraph = 0; paragraph < 8 && length < minChars; paragraph += 1) {
      parts.push(FILLER_PARAGRAPH);
      length += FILLER_PARAGRAPH.length;
    }
  }
  return parts.join("");
}
