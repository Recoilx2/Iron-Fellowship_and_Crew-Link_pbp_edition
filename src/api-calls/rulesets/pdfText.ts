import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

/**
 * PDF text extraction for builder documents (decision #308): the browser
 * reads a PDF's embedded text with pdfjs-dist and stores the text, so the
 * server only ever reads text pieces. A PDF whose pages average under 20
 * characters of text is treated as scanned -- a PDF of images with no text
 * layer, which this app does not OCR -- and refused with the fixed
 * message below; nothing from it is stored.
 */

export const PDF_NO_TEXT_MESSAGE =
  "This PDF has no text to read (scanned pages aren't supported)";

export const MIN_PDF_TEXT_CHARS_PER_PAGE = 20;

if (typeof window !== "undefined") {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

function textOfItems(
  items: Awaited<ReturnType<pdfjsLib.PDFPageProxy["getTextContent"]>>["items"]
): { text: string; characterCount: number } {
  let text = "";
  let characterCount = 0;
  for (const item of items) {
    if (!("str" in item)) {
      continue;
    }
    characterCount += item.str.length;
    // Items join exactly as pdfjs-dist emits them: it already carries
    // word spaces in the strings (or as space items of their own) using
    // each run's on-page position, so inventing a separator here would
    // split a word drawn contiguously across a font change. A line's
    // end is the one break pdfjs marks without text: hasEOL.
    text += item.str;
    if (item.hasEOL) {
      text += "\n";
    }
  }
  return { text, characterCount };
}

/**
 * The embedded text of one PDF, its pages joined in order, or a refusal
 * when the pages average under 20 characters of text each. Other failures
 * (for example bytes that are not a PDF at all) surface as pdfjs-dist's
 * own errors for the caller to report generically.
 */
export async function extractPdfText(data: Uint8Array): Promise<string> {
  // Verbosity ERRORS keeps pdfjs-dist's informational notices (the legacy
  // build notice under Node, the standard-font notice) out of the console
  // on every upload; unreadable PDFs still reject and are logged by the
  // caller as upload failures.
  const pdf = await pdfjsLib.getDocument({
    data,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  }).promise;
  try {
    const pageTexts: string[] = [];
    let characterCount = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const pageText = textOfItems(content.items);
        pageTexts.push(pageText.text.trim());
        // The average counts the PDF's own text characters, not the
        // separators joining the extracted items into lines.
        characterCount += pageText.characterCount;
      } finally {
        page.cleanup();
      }
    }
    if (
      pdf.numPages === 0 ||
      characterCount / pdf.numPages < MIN_PDF_TEXT_CHARS_PER_PAGE
    ) {
      throw new Error(PDF_NO_TEXT_MESSAGE);
    }
    return pageTexts.filter(Boolean).join("\n\n");
  } finally {
    await pdf.destroy();
  }
}
