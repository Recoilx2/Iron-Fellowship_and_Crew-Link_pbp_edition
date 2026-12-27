import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { uploadLocationMapBackgroundImage } from "api-calls/world/locations/uploadLocationMapBackgroundImage";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: uploading a location's map background. Only the
// boundaries are faked -- the Supabase client (storage and the location
// row) and the browser image APIs (createImageBitmap and canvas) -- so the
// real shrink-and-upload path runs. A map background over 4096 px must be
// redrawn at 4096 px on its long side; if this path ever falls back to the
// 1024 px default, the canvas the upload draws onto shrinks to 1024 px
// and this test fails (#266).
const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

interface FakeCanvas {
  width: number;
  height: number;
  getContext: () => {
    drawImage: (...args: unknown[]) => void;
  };
  toBlob: (callback: (blob: Blob | null) => void, type: string) => void;
}

const uploaded: Array<{ path: string; file: File }> = [];
const drawCalls: unknown[][] = [];
let fakeCanvas: FakeCanvas;

function stubSourceImage(width: number, height: number): void {
  vi.stubGlobal("createImageBitmap", async () => ({
    width,
    height,
    close: () => undefined,
  }));
  vi.stubGlobal("document", {
    createElement: (tagName: string) => {
      if (tagName !== "canvas") {
        throw new Error(`unexpected createElement call: ${tagName}`);
      }
      return fakeCanvas;
    },
  });
}

beforeEach(() => {
  uploaded.length = 0;
  drawCalls.length = 0;
  fakeCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: (...args: unknown[]) => {
        drawCalls.push(args);
      },
    }),
    toBlob: (callback, type) => {
      callback(new Blob(["shrunk"], { type }));
    },
  };
  mockedGetSupabaseClient.mockReturnValue({
    storage: {
      from: () => ({
        upload: async (path: string, file: File) => {
          uploaded.push({ path, file });
          return { error: null };
        },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: async () => ({
              data: { id: "location-1", world_id: "world-1", name: "Haven" },
              error: null,
            }),
          }),
        }),
      }),
      update: () => ({
        eq: () => ({
          select: async () => ({ data: [{ id: "location-1" }], error: null }),
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("location map background upload", () => {
  it("shrinks a wide map background to 4096 px on its long side", async () => {
    stubSourceImage(6000, 3000);
    const image = new File(["pixels"], "map.png", { type: "image/png" });

    await uploadLocationMapBackgroundImage({
      worldId: "world-1",
      locationId: "location-1",
      image,
    });

    expect(fakeCanvas.width).toBe(4096);
    expect(fakeCanvas.height).toBe(2048);
    expect(drawCalls).toEqual([[expect.anything(), 0, 0, 4096, 2048]]);
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0]?.path).toBe("world-1/location-1/map.png");
  });

  it("shrinks a tall map background to 4096 px on its long side", async () => {
    stubSourceImage(3000, 6000);
    const image = new File(["pixels"], "map.png", { type: "image/png" });

    await uploadLocationMapBackgroundImage({
      worldId: "world-1",
      locationId: "location-1",
      image,
    });

    expect(fakeCanvas.width).toBe(2048);
    expect(fakeCanvas.height).toBe(4096);
    expect(drawCalls).toEqual([[expect.anything(), 0, 0, 2048, 4096]]);
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0]?.path).toBe("world-1/location-1/map.png");
  });
});
