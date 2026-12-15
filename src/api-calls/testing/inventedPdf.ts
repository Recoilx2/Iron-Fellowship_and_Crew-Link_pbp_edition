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
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  const pageObjectNumber = (page: number) => 5 + page * 2;
  const contentObjectNumber = (page: number) => 6 + page * 2;
  objects[1] = `<< /Type /Pages /Kids [${pages
    .map((_, page) => `${pageObjectNumber(page)} 0 R`)
    .join(" ")}] /Count ${pages.length} >>`;
  pages.forEach((lines, page) => {
    objects[pageObjectNumber(page) - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Contents ${contentObjectNumber(page)} 0 R /Resources << /Font << /F1 4 0 R >> >> >>`;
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
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
      "/Resources << /XObject << /Im1 5 0 R >> >> >>",
    "<< /Length 30 >>\nstream\nq 100 0 0 100 72 600 cm /Im1 Do Q\nendstream",
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray " +
      "/BitsPerComponent 8 /Length 1 >>\nstream\n\x00\nendstream",
  ];
  return assemblePdf(objects);
}
