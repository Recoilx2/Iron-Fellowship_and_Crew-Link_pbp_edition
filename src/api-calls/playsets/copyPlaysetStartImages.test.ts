import { beforeEach, describe, expect, it, vi } from "vitest";

import { copyPlaysetStartImages } from "api-calls/playsets/copyPlaysetStartImages";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the playset image copy module (#373). The supabase
// client is the boundary: each playset image path is downloaded from
// `playset-images` and uploaded to its world path in `world-images`
// with the starting GM's own rights, a failure leaves that copy for
// the caller's retry, and the start is recorded complete only after
// every copy in the attempt has landed.
const state = {
  calls: [] as string[],
  uploads: [] as Array<{ bucket: string; path: string; contentType?: string }>,
  downloads: [] as Array<{ bucket: string; path: string }>,
  completedStarts: [] as string[],
  failDownloads: new Set<string>(),
  failUploads: new Set<string>(),
  completeError: null as { message: string } | null,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

const mapCopy = {
  sourcePath: "playset-1/location-1/map.png",
  targetPath: "world-1/location-copy-1/map.png",
};
const portraitCopy = {
  sourcePath: "playset-1/npc-1/portrait.png",
  targetPath: "world-1/npc-copy-1/portrait.png",
};

beforeEach(() => {
  state.calls = [];
  state.uploads = [];
  state.downloads = [];
  state.completedStarts = [];
  state.failDownloads = new Set();
  state.failUploads = new Set();
  state.completeError = null;
  mockedGetSupabaseClient.mockReturnValue({
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          state.calls.push(`download:${bucket}:${path}`);
          state.downloads.push({ bucket, path });
          if (state.failDownloads.has(path)) {
            return { data: null, error: { message: "download denied" } };
          }
          return {
            data: new Blob(["png-bytes"], { type: "image/png" }),
            error: null,
          };
        },
        upload: async (
          path: string,
          _file: Blob,
          options?: { contentType?: string }
        ) => {
          state.calls.push(`upload:${bucket}:${path}`);
          state.uploads.push({ bucket, path, contentType: options?.contentType });
          if (state.failUploads.has(path)) {
            return { data: null, error: { message: "upload refused" } };
          }
          return { data: { path }, error: null };
        },
      }),
    },
    rpc: async (name: string, params: { start_id: string }) => {
      state.calls.push(`rpc:${name}:${params.start_id}`);
      if (name === "complete_playset_image_copy") {
        if (state.completeError) {
          return { data: null, error: state.completeError };
        }
        state.completedStarts.push(params.start_id);
      }
      return { data: null, error: null };
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("copyPlaysetStartImages", () => {
  it("copies each playset image to its world path, then records the start complete", async () => {
    const result = await copyPlaysetStartImages({
      playsetStartId: "start-1",
      imageCopies: [mapCopy, portraitCopy],
    });

    expect(result).toEqual({ failedCopies: [], completed: true });
    expect(state.downloads).toEqual([
      { bucket: "playset-images", path: mapCopy.sourcePath },
      { bucket: "playset-images", path: portraitCopy.sourcePath },
    ]);
    expect(state.uploads).toEqual([
      { bucket: "world-images", path: mapCopy.targetPath, contentType: "image/png" },
      {
        bucket: "world-images",
        path: portraitCopy.targetPath,
        contentType: "image/png",
      },
    ]);
    expect(state.completedStarts).toEqual(["start-1"]);
    expect(state.calls[state.calls.length - 1]).toBe(
      "rpc:complete_playset_image_copy:start-1"
    );
  });

  it("records completion with no images to copy", async () => {
    const result = await copyPlaysetStartImages({
      playsetStartId: "start-1",
      imageCopies: [],
    });

    expect(result).toEqual({ failedCopies: [], completed: true });
    expect(state.completedStarts).toEqual(["start-1"]);
  });

  it("leaves a failed upload for the retry and does not record completion", async () => {
    state.failUploads.add(portraitCopy.targetPath);

    const result = await copyPlaysetStartImages({
      playsetStartId: "start-1",
      imageCopies: [mapCopy, portraitCopy],
    });

    expect(result).toEqual({ failedCopies: [portraitCopy], completed: false });
    expect(state.completedStarts).toEqual([]);
  });

  it("retries only the failed copies and records completion once they all land", async () => {
    state.failUploads.add(portraitCopy.targetPath);
    const first = await copyPlaysetStartImages({
      playsetStartId: "start-1",
      imageCopies: [mapCopy, portraitCopy],
    });
    expect(first.failedCopies).toEqual([portraitCopy]);

    state.uploads = [];
    state.downloads = [];
    state.failUploads.clear();

    const retry = await copyPlaysetStartImages({
      playsetStartId: "start-1",
      imageCopies: first.failedCopies,
    });

    expect(retry).toEqual({ failedCopies: [], completed: true });
    expect(state.downloads).toEqual([
      { bucket: "playset-images", path: portraitCopy.sourcePath },
    ]);
    expect(state.uploads).toEqual([
      {
        bucket: "world-images",
        path: portraitCopy.targetPath,
        contentType: "image/png",
      },
    ]);
    expect(state.completedStarts).toEqual(["start-1"]);
  });

  it("counts a failed download as a failed copy and carries on with the rest", async () => {
    state.failDownloads.add(mapCopy.sourcePath);

    const result = await copyPlaysetStartImages({
      playsetStartId: "start-1",
      imageCopies: [mapCopy, portraitCopy],
    });

    expect(result).toEqual({ failedCopies: [mapCopy], completed: false });
    expect(state.uploads.map((upload) => upload.path)).toEqual([
      portraitCopy.targetPath,
    ]);
    expect(state.completedStarts).toEqual([]);
  });

  it("reports not completed when recording completion itself fails", async () => {
    state.completeError = { message: "start not found" };

    const result = await copyPlaysetStartImages({
      playsetStartId: "start-1",
      imageCopies: [mapCopy],
    });

    expect(result).toEqual({ failedCopies: [], completed: false });
    expect(state.completedStarts).toEqual([]);
  });
});
