/**
 * Tests for the one stored-images read (ticket #994): the builder's
 * ticked images and the GM assistant's message images both come through
 * it, sized and typed by their bytes in this one place.
 *
 * Seam: the loader and the sniff it types by, against a fake storage
 * fetch. What this catches: a file named for one type but holding
 * another is served as what its bytes are, bytes that are no image are
 * refused, and a GIF — which the assistant's bucket takes — sniffs as
 * itself rather than being turned away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadStoredImageDataUrls,
  sniffImageMimeType,
  type StoredImageContext,
} from "./storedFiles";
import type { UpstreamFetch } from "./upstream";

const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10];
const JPEG_MAGIC = [255, 216, 255];
const GIF_MAGIC = [71, 73, 70, 56, 57, 97]; // "GIF89a"

describe("sniffImageMimeType (#994)", () => {
  it("names PNG bytes image/png", () => {
    expect(sniffImageMimeType(new Uint8Array(PNG_MAGIC))).toBe("image/png");
  });

  it("names GIF bytes image/gif", () => {
    expect(sniffImageMimeType(new Uint8Array(GIF_MAGIC))).toBe("image/gif");
    expect(
      sniffImageMimeType(new Uint8Array([71, 73, 70, 56, 55, 97, 1])),
    ).toBe("image/gif");
  });

  it("refuses GIF-like bytes that are not a GIF", () => {
    expect(sniffImageMimeType(new Uint8Array([71, 73, 70, 56]))).toBeNull();
    expect(
      sniffImageMimeType(new Uint8Array([71, 73, 70, 56, 57, 98])),
    ).toBeNull();
  });
});

/** A stored-images context whose storage answers with the given bytes. */
function imageContext(
  storage: Record<string, Uint8Array>,
): StoredImageContext {
  const fetchImpl: UpstreamFetch = async (input) => {
    const url = String(input);
    const marker = "/storage/v1/object/assistant-images/";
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
    supabaseUrl: "http://api-gw:8000",
    anonKey: "anon-key",
    callerToken: "caller-jwt",
    fetchImpl,
    bucket: "assistant-images",
  };
}

describe("loadStoredImageDataUrls (#994)", () => {
  it("types a data URL by its bytes, not its filename", async () => {
    // A file named .png holding JPEG bytes is served as image/jpeg.
    const jpegBytes = new Uint8Array([...JPEG_MAGIC, 1, 2, 3]);
    const result = await loadStoredImageDataUrls(
      imageContext({ "gm/conv/photo.png": jpegBytes }),
      ["gm/conv/photo.png"],
    );
    expect(result).toEqual({
      ok: true,
      urls: [
        `data:image/jpeg;base64,${btoa(String.fromCharCode(...jpegBytes))}`,
      ],
    });
  });

  it("serves a GIF as image/gif", async () => {
    const gifBytes = new Uint8Array([...GIF_MAGIC, 1, 0, 0]);
    const result = await loadStoredImageDataUrls(
      imageContext({ "gm/conv/clip.gif": gifBytes }),
      ["gm/conv/clip.gif"],
    );
    expect(result).toEqual({
      ok: true,
      urls: [
        `data:image/gif;base64,${btoa(String.fromCharCode(...gifBytes))}`,
      ],
    });
  });

  it("refuses bytes that sniff as no image type", async () => {
    const result = await loadStoredImageDataUrls(
      imageContext({
        "gm/conv/map.png": new TextEncoder().encode("not an image"),
      }),
      ["gm/conv/map.png"],
    );
    expect(result).toEqual({ ok: false, reason: "not-image" });
  });

  it("refuses a path that names no image file without fetching it", async () => {
    let fetched = false;
    const context = imageContext({});
    const counting: UpstreamFetch = async (input, init) => {
      fetched = true;
      return context.fetchImpl(input, init);
    };
    const result = await loadStoredImageDataUrls(
      { ...context, fetchImpl: counting },
      ["gm/conv/notes.txt"],
    );
    expect(result).toEqual({ ok: false, reason: "not-image" });
    expect(fetched).toBe(false);
  });
});

describe("per-image limit follows CHAT_IMAGE_MAX_MB (#1237)", () => {
  const MB = 1024 * 1024;

  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function loadWithEnv(env: Record<string, string>) {
    for (const [key, value] of Object.entries(env)) {
      vi.stubEnv(key, value);
    }
    return import("./storedFiles");
  }

  /** PNG-magic bytes of `size` bytes, for the loader's size check. */
  function pngOfSize(size: number): Uint8Array {
    const bytes = new Uint8Array(size);
    bytes.set(PNG_MAGIC);
    return bytes;
  }

  it("defaults to 10 MB, the bucket cap's default, and refuses over it", async () => {
    const { MAX_STORED_IMAGE_BYTES, loadStoredImageDataUrls: load } =
      await loadWithEnv({});
    expect(MAX_STORED_IMAGE_BYTES).toBe(10 * MB);
    const result = await load(
      imageContext({ "gm/conv/big.png": pngOfSize(10 * MB + 1) }),
      ["gm/conv/big.png"],
    );
    expect(result).toEqual({ ok: false, reason: "too-large", limit: "single" });
  });

  it("follows a larger deployment setting, so an image between the old cap and the bucket cap reaches the model", async () => {
    const { MAX_STORED_IMAGE_BYTES, loadStoredImageDataUrls: load } =
      await loadWithEnv({ CHAT_IMAGE_MAX_MB: "20" });
    expect(MAX_STORED_IMAGE_BYTES).toBe(20 * MB);
    const result = await load(
      imageContext({ "gm/conv/big.png": pngOfSize(11 * MB) }),
      ["gm/conv/big.png"],
    );
    expect(result.ok).toBe(true);
  });

  it("follows a smaller deployment setting instead of serving what the bucket would refuse", async () => {
    const { MAX_STORED_IMAGE_BYTES, loadStoredImageDataUrls: load } =
      await loadWithEnv({ CHAT_IMAGE_MAX_MB: "5" });
    expect(MAX_STORED_IMAGE_BYTES).toBe(5 * MB);
    const result = await load(
      imageContext({ "gm/conv/big.png": pngOfSize(7 * MB) }),
      ["gm/conv/big.png"],
    );
    expect(result).toEqual({ ok: false, reason: "too-large", limit: "single" });
  });

  it("falls back to the 10 MB default on a missing or broken deployment value", async () => {
    for (const value of ["", "huge", "0", "5abc", "5.9"]) {
      const { MAX_STORED_IMAGE_BYTES } = await loadWithEnv({
        CHAT_IMAGE_MAX_MB: value,
      });
      expect(MAX_STORED_IMAGE_BYTES).toBe(10 * MB);
      vi.resetModules();
      vi.unstubAllEnvs();
    }
  });
});
