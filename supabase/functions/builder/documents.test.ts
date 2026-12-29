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

import {
  MAX_TICKED_IMAGE_BYTES,
  MAX_TICKED_IMAGES_TOTAL_BYTES,
  loadTickedImageDataUrls,
  splitDocumentIntoPieces,
  type TickedImageContext,
} from "./documents";
import { sniffImageMimeType } from "../_shared/ai/storedFiles";
import type { BuilderEnv, UpstreamFetch } from "./env";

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

/** The magic bytes each supported image type starts with (#682). */
const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10];
const JPEG_MAGIC = [255, 216, 255];
const WEBP_MAGIC = [
  82, 73, 70, 70, // RIFF
  36, 0, 0, 0, // chunk size (any)
  87, 69, 66, 80, // WEBP
];

describe("sniffImageMimeType (#682)", () => {
  it("names PNG bytes image/png", () => {
    expect(sniffImageMimeType(new Uint8Array(PNG_MAGIC))).toBe("image/png");
    expect(
      sniffImageMimeType(new Uint8Array([...PNG_MAGIC, 1, 2, 3])),
    ).toBe("image/png");
  });

  it("names JPEG bytes image/jpeg", () => {
    expect(sniffImageMimeType(new Uint8Array(JPEG_MAGIC))).toBe("image/jpeg");
    expect(
      sniffImageMimeType(new Uint8Array([...JPEG_MAGIC, 224, 0, 16])),
    ).toBe("image/jpeg");
  });

  it("names WebP bytes image/webp", () => {
    expect(sniffImageMimeType(new Uint8Array(WEBP_MAGIC))).toBe("image/webp");
  });

  it("refuses RIFF bytes that are not WebP", () => {
    // RIFF....WAVE — a WAV file, not an image.
    const wav = new Uint8Array([...WEBP_MAGIC]);
    wav.set([87, 65, 86, 69], 8);
    expect(sniffImageMimeType(wav)).toBeNull();
  });

  it("refuses bytes that match no known image type", () => {
    expect(sniffImageMimeType(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
    expect(
      sniffImageMimeType(new TextEncoder().encode("# not an image\n")),
    ).toBeNull();
    expect(sniffImageMimeType(new Uint8Array([]))).toBeNull();
    expect(sniffImageMimeType(new Uint8Array([137, 80, 78]))).toBeNull();
  });
});

/** A ticked-image context whose storage answers with the given bytes. */
function imageContext(
  storage: Record<string, Uint8Array>,
): TickedImageContext {
  const fetchImpl: UpstreamFetch = async (input) => {
    const url = String(input);
    const marker = "/storage/v1/object/builder-documents/";
    const path = url
      .slice(url.indexOf(marker) + marker.length)
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    const bytes = storage[path];
    return bytes === undefined
      ? Response.json({ error: "not found" }, { status: 404 })
      : new Response(bytes, { status: 200 });
  };
  return {
    env: {
      supabaseUrl: "http://api-gw:8000",
      anonKey: "anon-key",
    } as BuilderEnv,
    callerToken: "caller-jwt",
    fetchImpl,
    userId: "user-1",
    documentFolder: "playset-1",
  };
}

/** PNG-magic bytes padded to `size`, for size-bound fixtures (#682). */
function pngBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(PNG_MAGIC, 0);
  return bytes;
}

describe("loadTickedImageDataUrls (#682)", () => {
  it("loads own images as data URLs typed by their bytes, not their name", async () => {
    // A file named .png holding JPEG bytes is served as image/jpeg.
    const jpegBytes = new Uint8Array([...JPEG_MAGIC, 1, 2, 3]);
    const context = imageContext({
      "user-1/playset-1/photo.png": jpegBytes,
    });
    const result = await loadTickedImageDataUrls(context, [
      "user-1/playset-1/photo.png",
    ]);
    expect(result).toEqual({
      ok: true,
      urls: [
        `data:image/jpeg;base64,${btoa(String.fromCharCode(...jpegBytes))}`,
      ],
    });
  });

  it("refuses an image that is not the caller's own as not-own", async () => {
    const context = imageContext({
      "user-2/playset-1/map.png": new Uint8Array(PNG_MAGIC),
    });
    const result = await loadTickedImageDataUrls(context, [
      "user-2/playset-1/map.png",
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("not-own");
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("refuses an image storage cannot read as unreadable", async () => {
    const context = imageContext({});
    const result = await loadTickedImageDataUrls(context, [
      "user-1/playset-1/map.png",
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("unreadable");
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("refuses bytes that match no known image type as unreadable", async () => {
    const context = imageContext({
      "user-1/playset-1/map.png": new TextEncoder().encode("not an image"),
    });
    const result = await loadTickedImageDataUrls(context, [
      "user-1/playset-1/map.png",
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("unreadable");
      expect(result.message).toContain("PNG, JPEG or WebP");
    }
  });

  it("refuses GIF bytes in a PNG-named upload, as the builder serves no GIFs (#994)", async () => {
    const context = imageContext({
      "user-1/playset-1/map.png": new Uint8Array([
        71, 73, 70, 56, 57, 97, 1, 0,
      ]),
    });
    const result = await loadTickedImageDataUrls(context, [
      "user-1/playset-1/map.png",
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("unreadable");
      expect(result.message).toContain("PNG, JPEG or WebP");
    }
  });

  it("refuses an image over the per-image bound as too-large, naming the limit", async () => {
    const context = imageContext({
      "user-1/playset-1/huge.png": pngBytes(MAX_TICKED_IMAGE_BYTES + 1),
    });
    const result = await loadTickedImageDataUrls(context, [
      "user-1/playset-1/huge.png",
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("too-large");
      expect(result.message).toContain("10 MB");
    }
  });

  it("refuses images over the turn total as too-large, naming the limit", async () => {
    // Three images a third of the total each (rounded up, so the
    // total passes the bound while each image stays under the
    // per-image one).
    const thirdOfTotal = Math.ceil(MAX_TICKED_IMAGES_TOTAL_BYTES / 3);
    const context = imageContext({
      "user-1/playset-1/a.png": pngBytes(thirdOfTotal),
      "user-1/playset-1/b.png": pngBytes(thirdOfTotal),
      "user-1/playset-1/c.png": pngBytes(thirdOfTotal),
    });
    const result = await loadTickedImageDataUrls(context, [
      "user-1/playset-1/a.png",
      "user-1/playset-1/b.png",
      "user-1/playset-1/c.png",
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("too-large");
      expect(result.message).toContain("25 MB");
    }
  });
});
