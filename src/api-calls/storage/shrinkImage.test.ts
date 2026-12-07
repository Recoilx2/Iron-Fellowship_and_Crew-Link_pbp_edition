import { describe, expect, it } from "vitest";

import {
  computeShrunkDimensions,
  MAX_MAP_BACKGROUND_DIMENSION,
  MAX_UPLOAD_DIMENSION,
  shrinkImageFile,
} from "api-calls/storage/shrinkImage";

describe("browser-side image shrinking", () => {
  it("leaves small images at their own size", () => {
    expect(computeShrunkDimensions(800, 600)).toEqual({
      width: 800,
      height: 600,
    });
  });

  it("shrinks the long edge to the limit", () => {
    expect(computeShrunkDimensions(2048, 1024)).toEqual({
      width: 1024,
      height: 512,
    });
    expect(computeShrunkDimensions(768, 3072)).toEqual({
      width: 256,
      height: 1024,
    });
  });

  it("keeps map backgrounds up to 4096 px and other images up to 1024 px", () => {
    expect(MAX_UPLOAD_DIMENSION).toBe(1024);
    expect(MAX_MAP_BACKGROUND_DIMENSION).toBe(4096);
    expect(
      computeShrunkDimensions(4096, 2048, MAX_MAP_BACKGROUND_DIMENSION)
    ).toEqual({ width: 4096, height: 2048 });
    expect(
      computeShrunkDimensions(6000, 3000, MAX_MAP_BACKGROUND_DIMENSION)
    ).toEqual({ width: 4096, height: 2048 });
    expect(computeShrunkDimensions(4096, 2048)).toEqual({
      width: 1024,
      height: 512,
    });
  });

  it("leaves degenerate sizes alone", () => {
    expect(computeShrunkDimensions(0, 0)).toEqual({ width: 0, height: 0 });
  });

  it("returns the original file where browser image APIs are missing", async () => {
    const file = new File(["pixels"], "portrait.png", {
      type: "image/png",
    });
    await expect(shrinkImageFile(file)).resolves.toBe(file);
  });
});
