/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";

// The toast has no provider outside React, so it would throw and swallow
// the rejection under test; these tests assert the rejection itself.
vi.mock("providers/SnackbarProvider/useSnackbar", () => ({
  createErrorSnackbar: vi.fn(),
  createInfoSnackbar: vi.fn(),
  createSuccessSnackbar: vi.fn(),
  createWarningSnackbar: vi.fn(),
  useSnackbar: () => ({}),
}));

import {
  adventurePictureAdapter,
  countPlaysetPictures,
  deletePlaysetPicture,
  listPlaysetPictures,
  loadPictureFile,
  loadPicturePreview,
  PICTURE_LIBRARY_BUCKET,
  updatePlaysetPicture,
} from "api-calls/playsets/playsetPictures";
import { getSupabaseClient } from "config/supabase.config";
import { PLAYSET_PICTURE_COLUMNS } from "api-calls/playsets/adventureKinds/pictureKind";

vi.mock("config/supabase.config");

// Seam under test: the adventure picture library's calls (#843). The
// supabase client is the boundary: each test names what the database
// and the bucket would answer and asserts what the calls ask for --
// the full-text prefix filter, the newest-first order, one storage
// download per preview with the viewer's own token (never a signed
// URL), only the edited columns on a save, and the delete's order
// (record first, then the stored file and its preview).

interface RecordedCall {
  table: string;
  method: string;
  args: unknown[];
}

interface Answer {
  data: unknown;
  error: unknown;
  count: number | null;
}

const state = {
  calls: [] as RecordedCall[],
  answers: {} as Record<string, Answer>,
  fallback: { data: [] as unknown, error: null as unknown, count: null } as Answer,
  downloads: [] as Array<{ bucket: string; path: string }>,
  removals: [] as Array<{ bucket: string; paths: string[] }>,
  removalError: null as unknown,
  downloadError: null as unknown,
  signedUrlCalls: 0,
  /** Everything that happened, in order, so the delete's order shows. */
  order: [] as string[],
};

function answerFor(table: string): Answer {
  return state.answers[table] ?? state.fallback;
}

function fakeQuery(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of [
    "select",
    "eq",
    "filter",
    "order",
    "update",
    "delete",
    "insert",
  ]) {
    chain[method] = (...args: unknown[]) => {
      state.calls.push({ table, method, args });
      state.order.push(`${table}.${method}`);
      return chain;
    };
  }
  const settle = () => Promise.resolve(answerFor(table));
  chain.single = settle;
  chain.maybeSingle = settle;
  chain.then = (
    resolve: (value: unknown) => void,
    reject?: (reason: unknown) => void
  ) => settle().then(resolve, reject);
  return chain;
}

const picture = {
  id: "picture-1",
  playset_id: "playset-1",
  storage_name: `playsets/playset-1/${"a".repeat(64)}.png`,
  preview_name: `playsets/playset-1/${"a".repeat(64)}-preview.jpg`,
  digest: "a".repeat(64),
  original_file_name: "saltmere-harbour.png",
  package_path: "",
  mime_type: "image/png",
  size_bytes: 2048,
  width: 800,
  height: 600,
  caption: "Saltmere harbour at dawn",
  tags: ["harbour"],
  kind: "map" as const,
  shared_with_players: false,
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: "2026-12-20T00:00:00.000Z",
};

const blob = new Blob([new Uint8Array(64)], { type: "image/png" });

beforeEach(() => {
  state.calls = [];
  state.order = [];
  state.answers = {};
  state.fallback = { data: [], error: null, count: null };
  state.downloads = [];
  state.removals = [];
  state.removalError = null;
  state.downloadError = null;
  state.signedUrlCalls = 0;
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:picture"),
    revokeObjectURL: vi.fn(),
  });
  vi.mocked(getSupabaseClient).mockReturnValue({
    from: (table: string) => fakeQuery(table),
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          state.downloads.push({ bucket, path });
          state.order.push(`${bucket}.download`);
          return state.downloadError
            ? { data: null, error: state.downloadError }
            : { data: blob, error: null };
        },
        remove: async (paths: string[]) => {
          state.removals.push({ bucket, paths });
          state.order.push(`${bucket}.remove`);
          return state.removalError
            ? { data: null, error: state.removalError }
            : { data: paths.map((path) => ({ name: path })), error: null };
        },
        createSignedUrl: async () => {
          state.signedUrlCalls += 1;
          return { data: null, error: new Error("never used") };
        },
      }),
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

const playsetId = "playset-1";

describe("the adventure picture library's list call", () => {
  it("lists the adventure's pictures newest first", async () => {
    state.answers.playset_pictures = { data: [picture], error: null, count: null };

    const pictures = await listPlaysetPictures({ playsetId });

    expect(pictures).toEqual([picture]);
    expect(state.calls.map((call) => call.method)).toEqual([
      "select",
      "eq",
      "order",
    ]);
    expect(state.calls[1].args).toEqual(["playset_id", playsetId]);
    expect(state.calls[2].args).toEqual(["created_at", { ascending: false }]);
  });

  it("searches the records' full-text column by word prefix and filters by kind", async () => {
    state.answers.playset_pictures = { data: [picture], error: null, count: null };

    await listPlaysetPictures({ playsetId, search: "Salt harb", kind: "map" });

    const filter = state.calls.find((call) => call.method === "filter");
    expect(filter?.args).toEqual(["search_vector", "fts", "salt:* & harb:*"]);
    const kind = state.calls.find(
      (call) => call.method === "eq" && call.args[0] === "kind"
    );
    expect(kind?.args).toEqual(["kind", "map"]);
  });

  it("sends no filter for an empty search or the All chip", async () => {
    await listPlaysetPictures({ playsetId, search: "   ", kind: "all" });

    expect(state.calls.some((call) => call.method === "filter")).toBe(false);
    expect(
      state.calls.some(
        (call) => call.method === "eq" && call.args[0] === "kind"
      )
    ).toBe(false);
  });

  it("rejects when the database refuses the read", async () => {
    state.answers.playset_pictures = {
      data: null,
      error: new Error("denied"),
      count: null,
    };

    await expect(listPlaysetPictures({ playsetId })).rejects.toThrow(
      "playset_pictures request failed: denied"
    );
  });
});

describe("the adventure picture library's count call", () => {
  it("counts every picture of the adventure, whatever the search shows", async () => {
    state.answers.playset_pictures = { data: null, error: null, count: 8 };

    await expect(countPlaysetPictures({ playsetId })).resolves.toBe(8);
    expect(state.calls[0].args).toEqual(["id", { count: "exact", head: true }]);
    expect(state.calls[1].args).toEqual(["playset_id", playsetId]);
  });
});

describe("loading a picture's bytes", () => {
  it("loads the preview through a storage download with the viewer's own token, never a signed URL", async () => {
    const url = await loadPicturePreview(picture);

    expect(url).toBe("blob:picture");
    expect(state.downloads).toEqual([
      { bucket: PICTURE_LIBRARY_BUCKET, path: picture.preview_name },
    ]);
    expect(state.signedUrlCalls).toBe(0);
  });

  it("loads the full file, not the preview, for the form", async () => {
    await loadPictureFile(picture);

    expect(state.downloads).toEqual([
      { bucket: PICTURE_LIBRARY_BUCKET, path: picture.storage_name },
    ]);
    expect(state.signedUrlCalls).toBe(0);
  });

  it("falls back to the full file when the picture has no preview", async () => {
    await loadPicturePreview({ ...picture, preview_name: null });

    expect(state.downloads).toEqual([
      { bucket: PICTURE_LIBRARY_BUCKET, path: picture.storage_name },
    ]);
  });

  it("rejects when the bucket refuses the download", async () => {
    state.downloadError = new Error("denied");

    await expect(loadPicturePreview(picture)).rejects.toBe(state.downloadError);
  });
});

describe("the adventure picture library's update call", () => {
  it("sends only the edited fields, under the picture's own id", async () => {
    state.answers.playset_pictures = { data: picture, error: null, count: null };

    const saved = await updatePlaysetPicture({
      pictureId: picture.id,
      caption: "Saltmere harbour at dawn",
      tags: ["harbour"],
      kind: "map",
      revealed: true,
    });

    expect(saved).toEqual(picture);
    const update = state.calls.find((call) => call.method === "update");
    expect(update?.args).toEqual([
      {
        caption: "Saltmere harbour at dawn",
        tags: ["harbour"],
        kind: "map",
        shared_with_players: true,
      },
    ]);
    expect(
      state.calls.find(
        (call) => call.method === "eq" && call.args[0] === "id"
      )?.args
    ).toEqual(["id", picture.id]);
    expect(state.calls.at(-1)?.args).toEqual([PLAYSET_PICTURE_COLUMNS]);
  });

  it("rejects when the update names nothing", async () => {
    await expect(updatePlaysetPicture({ pictureId: picture.id })).rejects.toThrow(
      "Nothing to update on the picture"
    );
  });
});

describe("the adventure picture library's delete call", () => {
  it("deletes the record, then the stored file and its preview", async () => {
    // The handout naming the picture has text of its own, so it shows
    // without the picture: the delete goes ahead.
    state.answers.playset_handouts = {
      data: [{ title: "Wanted", text: "Wanted for the bell theft." }],
      error: null,
      count: null,
    };
    state.answers.playset_pictures = { data: [{ id: picture.id }], error: null, count: null };

    await deletePlaysetPicture({ picture });

    expect(state.order).toEqual([
      "playset_handouts.select",
      "playset_handouts.eq",
      "playset_pictures.delete",
      "playset_pictures.eq",
      "playset_pictures.select",
      `${PICTURE_LIBRARY_BUCKET}.remove`,
    ]);
    expect(state.removals).toEqual([
      {
        bucket: PICTURE_LIBRARY_BUCKET,
        paths: [picture.storage_name, picture.preview_name],
      },
    ]);
  });

  it("refuses a picture that is all a handout holds, naming the handout, and deletes nothing", async () => {
    state.answers.playset_handouts = {
      data: [{ title: "Wanted: the bell thief", text: "   " }],
      error: null,
      count: null,
    };

    await expect(deletePlaysetPicture({ picture })).rejects.toThrow(
      "Wanted: the bell thief"
    );
    expect(state.calls.some((call) => call.method === "delete")).toBe(false);
    expect(state.removals).toEqual([]);
  });

  it("rejects when the delete matched no record", async () => {
    state.answers.playset_pictures = { data: [], error: null, count: null };

    await expect(deletePlaysetPicture({ picture })).rejects.toThrow(
      "Picture not found"
    );
    expect(state.removals).toEqual([]);
  });

  it("keeps the delete when the stored file cannot be removed, and logs it", async () => {
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    state.answers.playset_pictures = { data: [{ id: picture.id }], error: null, count: null };
    state.removalError = new Error("the file is still in use");

    await expect(deletePlaysetPicture({ picture })).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});

describe("the adventure's picture form adapter", () => {
  it("saves the form's values as the record's own columns, revealed when asked", async () => {
    state.answers.playset_pictures = {
      data: { ...picture, shared_with_players: true },
      error: null,
      count: null,
    };

    const adapter = adventurePictureAdapter(picture);
    await adapter.save({
      caption: "Saltmere harbour at dawn",
      tags: ["harbour", "tide"],
      kind: "scene",
      revealed: true,
    });

    const update = state.calls.find((call) => call.method === "update");
    expect(update?.args).toEqual([
      {
        caption: "Saltmere harbour at dawn",
        tags: ["harbour", "tide"],
        kind: "scene",
        shared_with_players: true,
      },
    ]);
  });

  it("deletes through the same delete call", async () => {
    state.answers.playset_handouts = {
      data: [{ title: "Wanted", text: "Wanted for the bell theft." }],
      error: null,
      count: null,
    };
    state.answers.playset_pictures = { data: [{ id: picture.id }], error: null, count: null };

    const adapter = adventurePictureAdapter(picture);
    await adapter.remove?.();

    expect(state.removals).toHaveLength(1);
  });
});
