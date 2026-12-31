/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { saveWorldPicture } from "api-calls/world/saveWorldPicture";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the world picture save call's public behaviour
// (#814). The supabase RPC is the boundary: each test names the
// response the database would give and asserts what the call sends
// (the picture under its caller-chosen id, in stored field names)
// and what it rejects with (the database's refusal).

const rpc = vi.hoisted(() => vi.fn());

const pictureId = "11111111-2222-4333-8444-555555555555";
const worldId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const digest = "a".repeat(64);

const state = {
  response: {
    data: pictureId as string | null,
    error: null as { message: string; code?: string } | null,
  },
};

beforeEach(() => {
  rpc.mockReset();
  state.response = { data: pictureId, error: null };
  rpc.mockImplementation(async () => state.response);
  vi.mocked(getSupabaseClient).mockReturnValue({
    rpc,
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

const picture = {
  id: pictureId,
  storageName: `worlds/${worldId}/${digest}.png`,
  previewName: `worlds/${worldId}/${digest}-preview.jpg`,
  digest,
  originalFileName: "harbour.png",
  packagePath: "pictures/harbour.png",
  mimeType: "image/png",
  sizeBytes: 12345,
  width: 800,
  height: 600,
  caption: "Saltmere harbour at dawn",
  tags: ["harbour"],
  kind: "map" as const,
};

describe("saveWorldPicture", () => {
  it("sends the picture under its given id for the world and returns the saved record id", async () => {
    const result = await saveWorldPicture({ worldId, picture });

    expect(result).toEqual({ pictureId });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("save_world_picture", {
      p_world_id: worldId,
      p_picture: {
        id: pictureId,
        storage_name: picture.storageName,
        preview_name: picture.previewName,
        digest,
        original_file_name: "harbour.png",
        package_path: "pictures/harbour.png",
        mime_type: "image/png",
        size_bytes: 12345,
        width: 800,
        height: 600,
        caption: "Saltmere harbour at dawn",
        tags: ["harbour"],
        kind: "map",
      },
    });
  });

  it("omits the preview name when none is given, so an update keeps the stored preview", async () => {
    const { previewName: _previewName, ...withoutPreview } = picture;
    void _previewName;

    await saveWorldPicture({ worldId, picture: withoutPreview });

    const [, args] = rpc.mock.calls[0] as [
      string,
      { p_picture: Record<string, unknown> },
    ];
    expect(args.p_picture).not.toHaveProperty("preview_name");
  });

  it("rejects with the database's refusal", async () => {
    const refusal = {
      message: "only a world GM can save a world picture",
      code: "42501",
    };
    state.response = { data: null, error: refusal };

    await expect(saveWorldPicture({ worldId, picture })).rejects.toBe(refusal);
  });
});
