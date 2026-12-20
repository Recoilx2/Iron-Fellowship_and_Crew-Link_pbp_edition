import { describe, expect, it } from "vitest";

import {
  PDF_NO_TEXT_MESSAGE,
  extractPdfText,
} from "api-calls/rulesets/pdfText";
import {
  inventedFontSplitPdf,
  inventedImageOnlyPdf,
  inventedPositionSpacedPdf,
  inventedTextPdf,
} from "api-calls/testing/inventedPdf";

// Seam under test: PDF text extraction for builder documents (decision
// #308). A text PDF's embedded words come out as text; a PDF whose pages
// average under 20 characters of text is treated as scanned and refused
// with the fixed message. The test PDFs are generated in
// api-calls/testing/inventedPdf and contain invented text only.

describe("extractPdfText", () => {
  it("extracts the words of a small invented text PDF", async () => {
    const text = await extractPdfText(
      inventedTextPdf([
        [
          "When the lantern is lit, roll twice",
          "and mark the harbour in ink.",
        ],
      ])
    );

    expect(text).toContain("When the lantern is lit, roll twice");
    expect(text).toContain("and mark the harbour in ink.");
  });

  it("extracts the words of every page", async () => {
    const text = await extractPdfText(
      inventedTextPdf([
        ["First page invented words for the rule"],
        ["Second page more invented words here"],
      ])
    );

    expect(text).toContain("First page invented words for the rule");
    expect(text).toContain("Second page more invented words here");
  });

  it("does not split a word drawn contiguously across two fonts", async () => {
    const text = await extractPdfText(inventedFontSplitPdf());

    expect(text).toContain(
      "When the lantern is lit, roll twice and mark the harbour in ink."
    );
  });

  it("keeps words apart when only their position separates them", async () => {
    const text = await extractPdfText(inventedPositionSpacedPdf());

    expect(text).toContain(
      "mark the harbour in ink when the lantern is lit"
    );
  });

  it("refuses an image-only PDF with the scanned message", async () => {
    await expect(extractPdfText(inventedImageOnlyPdf())).rejects.toThrow(
      PDF_NO_TEXT_MESSAGE
    );
    expect(PDF_NO_TEXT_MESSAGE).toBe(
      "This PDF has no text to read (scanned pages aren't supported)"
    );
  });

  it("refuses a PDF averaging under 20 characters a page, and accepts 20", async () => {
    await expect(
      extractPdfText(inventedTextPdf([["Short note."]]))
    ).rejects.toThrow(PDF_NO_TEXT_MESSAGE);
    // The 20 characters are the PDF's own text characters, not the
    // separators joining text extracted line by line: fourteen
    // characters over seven lines is still under the average.
    await expect(
      extractPdfText(
        inventedTextPdf([["ab", "cd", "ef", "gh", "ij", "kl", "mn"]])
      )
    ).rejects.toThrow(PDF_NO_TEXT_MESSAGE);

    const twentyChars = "12345678901234567890";
    await expect(
      extractPdfText(inventedTextPdf([[twentyChars]]))
    ).resolves.toContain(twentyChars);
  });
});
