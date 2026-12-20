/**
 * Tests for cutting a builder document into 12,000-character pieces
 * (ticket #326, decision #308).
 *
 * Seam: the pure splitting function the `read_document` tool serves
 * pieces from. What this catches: a paragraph break in a piece's last
 * tenth ends the piece there, a break earlier (or none) does not, no
 * piece ever exceeds the limit, and the pieces reassemble into the
 * document exactly. Expected lengths are worked examples from the
 * decision (12,000 characters, last tenth = from 10,800), not
 * recomputed the way the code computes them.
 */
import { describe, expect, it } from "vitest";

import { splitDocumentIntoPieces } from "./documents";

const PIECE_CHARS = 12000;

describe("splitDocumentIntoPieces (#326)", () => {
  it("ending a piece at a paragraph break falling in its last tenth", () => {
    const firstParagraph = "a".repeat(11500);
    const secondParagraph = "b".repeat(5000);
    const text = `${firstParagraph}\n\n${secondParagraph}`;

    const pieces = splitDocumentIntoPieces(text);

    expect(pieces).toHaveLength(2);
    // The break at 11,500 sits in the last tenth (from 10,800), so the
    // first piece ends right after it instead of at 12,000.
    expect(pieces[0]).toBe(`${firstParagraph}\n\n`);
    expect(pieces[0].length).toBe(11502);
    expect(pieces[1]).toBe(secondParagraph);
  });

  it("ends a piece at a CRLF paragraph break in its last tenth", () => {
    const firstParagraph = "a".repeat(11500);
    const text = `${firstParagraph}\r\n\r\n${"b".repeat(2000)}`;

    const pieces = splitDocumentIntoPieces(text);

    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toBe(`${firstParagraph}\r\n\r\n`);
    expect(pieces.join("")).toBe(text);
  });

  it("does not end a piece at a paragraph break before the last tenth", () => {
    const text = `${"a".repeat(100)}\n\n${"b".repeat(20000)}`;

    const pieces = splitDocumentIntoPieces(text);

    expect(pieces[0].length).toBe(PIECE_CHARS);
    expect(pieces.join("")).toBe(text);
  });

  it("cuts at the limit when there is no paragraph break to cut at", () => {
    const text = "c".repeat(25000);

    const pieces = splitDocumentIntoPieces(text);

    expect(pieces.map((piece) => piece.length)).toEqual([
      PIECE_CHARS,
      PIECE_CHARS,
      1000,
    ]);
    expect(pieces.join("")).toBe(text);
  });

  it("keeps a short document as one piece and an empty one as none", () => {
    expect(splitDocumentIntoPieces("# Invented rules\n")).toEqual([
      "# Invented rules\n",
    ]);
    expect(splitDocumentIntoPieces("")).toEqual([]);
  });
});
