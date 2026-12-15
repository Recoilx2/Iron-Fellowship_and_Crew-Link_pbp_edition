/**
 * Minimal invented PDFs for the builder-document tests (ticket #325):
 * hand-built bytes carrying only invented text, so the extraction tests
 * -- unit and browser -- generate their PDFs in the test instead of
 * committing a binary fixture. Built with correct cross-reference
 * offsets; pdfjs-dist reads them like any other PDF.
 */

function escapePdfString(text: string): string {
  return text.replace(/[\\()]/g, (char) => `\\${char}`);
}

function assemblePdf(objects: string[]): Uint8Array {
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf +=
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/**
 * A minimal PDF whose pages carry the given lines of text, one page per
 * entry, under the standard Helvetica font.
 */
export function inventedTextPdf(pages: string[][]): Uint8Array {
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  const pageObjectNumber = (page: number) => 4 + page * 2;
  const contentObjectNumber = (page: number) => 5 + page * 2;
  objects[1] = `<< /Type /Pages /Kids [${pages
    .map((_, page) => `${pageObjectNumber(page)} 0 R`)
    .join(" ")}] /Count ${pages.length} >>`;
  pages.forEach((lines, page) => {
    objects[pageObjectNumber(page) - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Contents ${contentObjectNumber(page)} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    const content =
      "BT /F1 12 Tf 72 720 Td " +
      lines.map((line) => `(${escapePdfString(line)}) Tj T*`).join(" ") +
      " ET";
    objects[contentObjectNumber(page) - 1] =
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });
  return assemblePdf(objects);
}

/**
 * A minimal PDF whose single page shows a one-pixel image and carries no
 * text at all, like a scanned page.
 */
export function inventedImageOnlyPdf(): Uint8Array {
  const content = "q 100 0 0 100 72 600 cm /Im1 Do Q";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
      "/Resources << /XObject << /Im1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray " +
      "/BitsPerComponent 8 /Length 1 >>\nstream\n\x00\nendstream",
  ];
  return assemblePdf(objects);
}

function onePagePdfWithFonts(content: string): Uint8Array {
  return assemblePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [5 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R " +
      "/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]);
}

/**
 * A PDF whose first word is drawn contiguously across two fonts: "W" in
 * Helvetica immediately followed by "hen …" in Times, with no gap and no
 * space glyph between them.
 */
export function inventedFontSplitPdf(): Uint8Array {
  return onePagePdfWithFonts(
    "BT /F1 12 Tf 72 720 Td (W) Tj /F2 12 Tf " +
      "(hen the lantern is lit, roll twice and mark the harbour in ink.) Tj ET"
  );
}

/**
 * A PDF whose first two words are apart by position alone: one TJ run
 * moves the second word a word-space to the right, with no space glyph
 * between them.
 */
export function inventedPositionSpacedPdf(): Uint8Array {
  return onePagePdfWithFonts(
    "BT /F1 12 Tf 72 720 Td [(mark) -300 (the harbour in ink when the lantern is lit)] TJ ET"
  );
}
