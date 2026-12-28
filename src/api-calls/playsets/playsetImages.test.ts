import { beforeEach, describe, expect, it, vi } from "vitest";

import { copyBuilderImageToPlaysetImage } from "api-calls/playsets/playsetImages";
import {
  MAX_FILE_SIZE,
  imageSizeError,
} from "api-calls/storage/imageLimits";
import {
  MAX_MAP_BACKGROUND_DIMENSION,
  shrinkImageFile,
} from "api-calls/storage/shrinkImage";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");
vi.mock("api-calls/storage/shrinkImage", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("api-calls/storage/shrinkImage")>();
  return { ...original, shrinkImageFile: vi.fn() };
});

// Seam under test: copying one builder-uploaded image into the
// playset-images bucket (#383, shrunk per #682). The supabase client is
// the boundary: the bytes are downloaded from the builder-documents
// folder and uploaded under the playset item's folder, but only after
// passing through shrinkImageFile at the map-background dimension, and
// an image still over the size limit after shrinking is refused before
// anything is uploaded. shrinkImageFile itself is mocked: it falls back
// to the original file where browser image APIs are missing, which is
// every non-browser test environment.
const state = {
  downloads: [] as Array<{ bucket: string; path: string }>,
  uploads: [] as Array<{
    bucket: string;
    path: string;
    body: Blob;
    contentType?: string;
  }>,
  downloadBlob: null as Blob | null,
  downloadError: null as { message: string } | null,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);
const mockedShrinkImageFile = vi.mocked(shrinkImageFile);

const params = {
  uid: "user-1",
  playsetId: "playset-1",
  itemId: "item-1",
  filename: "map.png",
};

beforeEach(() => {
  state.downloads = [];
  state.uploads = [];
  state.downloadError = null;
  state.downloadBlob = new Blob([new Uint8Array(2048)], {
    type: "image/png",
  });
  mockedShrinkImageFile.mockReset();
  mockedGetSupabaseClient.mockReturnValue({
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          state.downloads.push({ bucket, path });
          if (state.downloadError) {
            return { data: null, error: state.downloadError };
          }
          return { data: state.downloadBlob, error: null };
        },
        upload: async (
          path: string,
          body: Blob,
          options?: { contentType?: string }
        ) => {
          state.uploads.push({
            bucket,
            path,
            body,
            contentType: options?.contentType,
          });
          return { data: { path }, error: null };
        },
      }),
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("copyBuilderImageToPlaysetImage", () => {
  it("shrinks the downloaded builder image before uploading it", async () => {
    const shrunkFile = new File([new Uint8Array(128)], "map.png", {
      type: "image/png",
    });
    mockedShrinkImageFile.mockResolvedValue(shrunkFile);

    await copyBuilderImageToPlaysetImage(params);

    expect(state.downloads).toEqual([
      {
        bucket: "builder-documents",
        path: "user-1/playset-playset-1/map.png",
      },
    ]);
    expect(mockedShrinkImageFile).toHaveBeenCalledTimes(1);
    const [fileArg, maxDimensionArg] = mockedShrinkImageFile.mock.calls[0];
    expect(fileArg).toBeInstanceOf(File);
    expect(fileArg.name).toBe("map.png");
    expect(fileArg.size).toBe(state.downloadBlob?.size);
    expect(fileArg.type).toBe("image/png");
    expect(maxDimensionArg).toBe(MAX_MAP_BACKGROUND_DIMENSION);

    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0].bucket).toBe("playset-images");
    expect(state.uploads[0].path).toBe("playset-1/item-1/map.png");
    // The shrunk file goes up, not the raw downloaded blob.
    expect(state.uploads[0].body).toBe(shrunkFile);
    expect(state.uploads[0].body.size).toBe(128);
    expect(state.uploads[0].contentType).toBe("image/png");
  });

  it("refuses an image still over the size limit after shrinking", async () => {
    const tooBig = new File([new Uint8Array(MAX_FILE_SIZE + 1)], "map.png", {
      type: "image/png",
    });
    mockedShrinkImageFile.mockResolvedValue(tooBig);

    await expect(copyBuilderImageToPlaysetImage(params)).rejects.toThrow(
      imageSizeError(MAX_FILE_SIZE + 1) as string
    );
    expect(state.uploads).toEqual([]);
  });
});
