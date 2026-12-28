import { beforeEach, describe, expect, it, vi } from "vitest";

const shrinkImageFile = vi.fn();

vi.mock("api-calls/storage/shrinkImage", () => ({
  MAX_UPLOAD_DIMENSION: 1024,
  shrinkImageFile: (...args: unknown[]) => shrinkImageFile(...args),
}));
vi.mock("config/supabase.config");

import { uploadWorldImageFile } from "api-calls/world/worldImageStorage";

// Seam under test: uploadWorldImageFile's post-shrink size check
// (ticket #464). When the shrunk image is still over the limit, it throws
// the shared refusal naming the limit and never uploads; the world image
// pickers then show that refusal (covered by
// postShrinkImageRefusal.test.tsx). Shrinking is stubbed at its boundary
// to return a still-oversize file.
const stillOversizeFile = new File(["x"], "huge.png", { type: "image/png" });
Object.defineProperty(stillOversizeFile, "size", { value: 11 * 1024 * 1024 });

beforeEach(() => {
  shrinkImageFile.mockReset();
  shrinkImageFile.mockResolvedValue(stillOversizeFile);
});

describe("uploadWorldImageFile post-shrink size check", () => {
  it("throws the shared refusal naming the limit when the shrunk image is still over it", async () => {
    const picked = new File(["x"], "huge.png", { type: "image/png" });

    await expect(
      uploadWorldImageFile("world-1", "location-1", picked)
    ).rejects.toThrow("Image must be smaller than 10 MB in size.");
    expect(shrinkImageFile).toHaveBeenCalledWith(picked, 1024);
  });
});
