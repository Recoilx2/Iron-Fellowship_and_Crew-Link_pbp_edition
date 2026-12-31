import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  sha256HexDigest,
  uploadPictures,
} from "api-calls/storage/uploadPictures";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the one picture upload module (#815). Only the
// boundaries are faked -- the Supabase storage client and the browser
// image APIs (createImageBitmap and canvas) -- so the real checking,
// shrinking, digest, preview and four-at-a-time upload path runs.

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngBytes(label: string): Uint8Array {
  return new Uint8Array([
    ...PNG_SIGNATURE,
    ...new TextEncoder().encode(label),
  ]);
}

function jpegBytes(label: string): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    ...new TextEncoder().encode(label),
  ]);
}

function webpBytes(label: string): Uint8Array {
  return new Uint8Array([
    ...new TextEncoder().encode("RIFF"),
    0x10,
    0x00,
    0x00,
    0x00,
    ...new TextEncoder().encode("WEBP"),
    ...new TextEncoder().encode(label),
  ]);
}

function gifBytes(label: string): Uint8Array {
  return new Uint8Array([
    ...new TextEncoder().encode("GIF89a"),
    ...new TextEncoder().encode(label),
  ]);
}

interface FakeCanvas {
  width: number;
  height: number;
  getContext: () => {
    drawImage: (...args: unknown[]) => void;
  };
  toBlob: (callback: (blob: Blob | null) => void, type: string) => void;
  blobType?: string;
}

interface RecordedUpload {
  path: string;
  size: number;
  type: string;
}

let bitmapWidth = 800;
let bitmapHeight = 600;
let canvasBlob: Blob = new Blob(["shrunk"], { type: "image/png" });
let canvases: FakeCanvas[] = [];
let uploads: RecordedUpload[] = [];
let activeUploads = 0;
let maxActiveUploads = 0;
let seenBucket: string | undefined;
let failMarker: string | null = null;
let existsMarker: string | null = null;

function stubBrowserImages(): void {
  vi.stubGlobal("createImageBitmap", async () => ({
    width: bitmapWidth,
    height: bitmapHeight,
    close: () => undefined,
  }));
  vi.stubGlobal("document", {
    createElement: (tagName: string) => {
      if (tagName !== "canvas") {
        throw new Error(`unexpected createElement call: ${tagName}`);
      }
      const canvas: FakeCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: () => undefined,
        }),
        toBlob: (callback, type) => {
          canvas.blobType = type;
          callback(new Blob([canvasBlob], { type }));
        },
      };
      canvases.push(canvas);
      return canvas;
    },
  });
}

beforeEach(() => {
  bitmapWidth = 800;
  bitmapHeight = 600;
  canvasBlob = new Blob(["shrunk"], { type: "image/png" });
  canvases = [];
  uploads = [];
  activeUploads = 0;
  maxActiveUploads = 0;
  seenBucket = undefined;
  failMarker = null;
  existsMarker = null;
  stubBrowserImages();
  mockedGetSupabaseClient.mockReturnValue({
    storage: {
      from: (bucket: string) => {
        seenBucket = bucket;
        return {
          upload: async (path: string, file: Blob) => {
            activeUploads += 1;
            maxActiveUploads = Math.max(maxActiveUploads, activeUploads);
            try {
              await new Promise((resolve) => setTimeout(resolve, 5));
              const isPreview = path.endsWith("-preview.jpg");
              const text = isPreview ? "" : await file.text();
              if (failMarker && text.includes(failMarker)) {
                return { error: { message: "storage boom" } };
              }
              if (existsMarker && text.includes(existsMarker)) {
                return {
                  error: {
                    message: "The resource already exists",
                    status: 409,
                  },
                };
              }
              uploads.push({ path, size: file.size, type: file.type });
              return { error: null };
            } finally {
              activeUploads -= 1;
            }
          },
        };
      },
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("picture upload digest", () => {
  it("matches the SHA-256 of a known byte string", async () => {
    await expect(
      sha256HexDigest(new TextEncoder().encode("abc"))
    ).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});

describe("uploadPictures", () => {
  it("runs at most four uploads at once and reports progress for ten files", async () => {
    const files = Array.from({ length: 10 }, (_, index) => ({
      file: new File([pngBytes(`picture-${index}`)], `picture-${index}.png`, {
        type: "image/png",
      }),
      path: `pictures/picture-${index}.png`,
    }));
    const onProgress = vi.fn();

    const result = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files,
      onProgress,
    });

    expect(seenBucket).toBe("adventure-pictures");
    expect(maxActiveUploads).toBe(4);
    expect(result.failed).toEqual([]);
    expect(result.uploaded).toHaveLength(10);
    expect(onProgress).toHaveBeenCalledTimes(10);
    expect(onProgress).toHaveBeenLastCalledWith({
      done: 10,
      total: 10,
      failures: 0,
    });

    const first = result.uploaded[0];
    expect(first?.path).toBe("pictures/picture-0.png");
    expect(first?.originalName).toBe("picture-0.png");
    expect(first?.storageName).toMatch(/^[0-9a-f]{64}\.png$/);
    expect(first?.previewName).toBe(
      `${first?.storageName.replace(/\.png$/, "")}-preview.jpg`
    );
    expect(first?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(first?.type).toBe("image/png");
    expect(first?.size).toBe(pngBytes("picture-0").length);
    expect(first?.width).toBe(800);
    expect(first?.height).toBe(600);

    const mainPaths = uploads
      .map((upload) => upload.path)
      .filter((path) => !path.endsWith("-preview.jpg"));
    expect(mainPaths).toHaveLength(10);
    expect(mainPaths[0]).toBe(
      `adventures/adventure-1/${first?.storageName}`
    );
    expect(
      uploads.some(
        (upload) =>
          upload.path === `adventures/adventure-1/${first?.previewName}`
      )
    ).toBe(true);
  });

  it("refuses an SVG by content with the exact message", async () => {
    const svg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>'],
      "abbey-plan.svg",
      { type: "image/svg+xml" }
    );

    const result = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files: [{ file: svg, path: "pictures/abbey-plan.svg" }],
    });

    expect(result.uploaded).toEqual([]);
    expect(result.failed).toEqual([
      {
        path: "pictures/abbey-plan.svg",
        reason:
          "pictures/abbey-plan.svg: SVG pictures aren't accepted; use PNG, JPEG, WebP or GIF.",
      },
    ]);
    expect(uploads).toEqual([]);
  });

  it("refuses a renamed text file by content, named", async () => {
    const text = new File(["just some plain text"], "notes.png", {
      type: "image/png",
    });

    const result = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files: [{ file: text, path: "pictures/notes.png" }],
    });

    expect(result.uploaded).toEqual([]);
    expect(result.failed).toEqual([
      {
        path: "pictures/notes.png",
        reason:
          "pictures/notes.png: unsupported picture type; use PNG, JPEG, WebP or GIF.",
      },
    ]);
    expect(uploads).toEqual([]);
  });

  it("accepts JPEG, WebP and GIF by content and previews each as JPEG", async () => {
    const files = [
      {
        file: new File([jpegBytes("photo")], "photo.jpg", {
          type: "image/jpeg",
        }),
        path: "pictures/photo.jpg",
      },
      {
        file: new File([webpBytes("drawing")], "drawing.webp", {
          type: "image/webp",
        }),
        path: "pictures/drawing.webp",
      },
      {
        file: new File([gifBytes("animation")], "animation.gif", {
          type: "image/gif",
        }),
        path: "pictures/animation.gif",
      },
    ];

    const result = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files,
    });

    expect(result.failed).toEqual([]);
    expect(result.uploaded.map((fact) => fact.type)).toEqual([
      "image/jpeg",
      "image/webp",
      "image/gif",
    ]);
    expect(result.uploaded.map((fact) => fact.storageName.split(".").pop())).toEqual([
      "jpg",
      "webp",
      "gif",
    ]);
    const previewUploads = uploads.filter((upload) =>
      upload.path.endsWith("-preview.jpg")
    );
    expect(previewUploads).toHaveLength(3);
    expect(previewUploads.map((upload) => upload.type)).toEqual([
      "image/jpeg",
      "image/jpeg",
      "image/jpeg",
    ]);
    expect(canvases.map((canvas) => canvas.blobType)).toContain("image/jpeg");
  });

  it("shrinks an oversize picture to 4096 px on its long side", async () => {
    bitmapWidth = 6000;
    bitmapHeight = 3000;
    const file = new File([pngBytes("huge-map")], "huge-map.png", {
      type: "image/png",
    });

    const result = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files: [{ file, path: "pictures/huge-map.png" }],
    });

    expect(result.failed).toEqual([]);
    expect(result.uploaded[0]?.width).toBe(4096);
    expect(result.uploaded[0]?.height).toBe(2048);
    expect(
      canvases.some((canvas) => canvas.width === 4096 && canvas.height === 2048)
    ).toBe(true);
    expect(
      canvases.some((canvas) => canvas.width === 320 && canvas.height === 160)
    ).toBe(true);
  });

  it("refuses a picture still over 10 MB after shrinking, named", async () => {
    canvasBlob = new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], {
      type: "image/png",
    });
    const bigBytes = new Uint8Array(10 * 1024 * 1024 + 1);
    bigBytes.set(PNG_SIGNATURE);
    const file = new File([bigBytes], "huge.png", { type: "image/png" });

    const result = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files: [{ file, path: "pictures/huge.png" }],
    });

    expect(result.uploaded).toEqual([]);
    expect(result.failed).toEqual([
      {
        path: "pictures/huge.png",
        reason: "pictures/huge.png: still over 10 MB after shrinking.",
      },
    ]);
    expect(uploads).toEqual([]);
  });

  it("counts a picture the bucket says already exists as done", async () => {
    existsMarker = "already-there";
    const file = new File([pngBytes("already-there")], "already.png", {
      type: "image/png",
    });

    const result = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files: [{ file, path: "pictures/already.png" }],
    });

    expect(result.failed).toEqual([]);
    expect(result.uploaded).toHaveLength(1);
    expect(result.uploaded[0]?.path).toBe("pictures/already.png");
  });

  it("reports failures and a retry uploads only those", async () => {
    const files = [
      {
        file: new File([pngBytes("good-one")], "good.png", {
          type: "image/png",
        }),
        path: "pictures/good.png",
      },
      {
        file: new File([pngBytes("fail-one")], "fail-one.png", {
          type: "image/png",
        }),
        path: "pictures/fail-one.png",
      },
      {
        file: new File([pngBytes("fail-two")], "fail-two.png", {
          type: "image/png",
        }),
        path: "pictures/fail-two.png",
      },
    ];
    failMarker = "fail-";
    const onProgress = vi.fn();

    const first = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files,
      onProgress,
    });

    expect(first.uploaded.map((fact) => fact.path)).toEqual([
      "pictures/good.png",
    ]);
    expect(first.failed).toEqual([
      { path: "pictures/fail-one.png", reason: "pictures/fail-one.png: storage boom" },
      { path: "pictures/fail-two.png", reason: "pictures/fail-two.png: storage boom" },
    ]);
    expect(onProgress).toHaveBeenLastCalledWith({
      done: 1,
      total: 3,
      failures: 2,
    });

    failMarker = null;
    uploads = [];
    const retryFiles = first.failed.flatMap((failure) =>
      files.filter((entry) => entry.path === failure.path)
    );
    const second = await uploadPictures({
      bucket: "adventure-pictures",
      folder: "adventures/adventure-1",
      files: retryFiles,
    });

    expect(second.failed).toEqual([]);
    expect(second.uploaded.map((fact) => fact.path)).toEqual([
      "pictures/fail-one.png",
      "pictures/fail-two.png",
    ]);
    expect(uploads).toHaveLength(4);
  });
});
