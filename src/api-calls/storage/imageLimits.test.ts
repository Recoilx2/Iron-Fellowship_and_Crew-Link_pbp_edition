import { describe, expect, it } from "vitest";

import {
  homebrewImageSizeError,
  imageSizeError,
  imageSizeRefusalMessage,
  MAX_FILE_SIZE,
  MAX_FILE_SIZE_LABEL,
  MAX_HOMEBREW_IMAGE_SIZE,
  MAX_HOMEBREW_IMAGE_LABEL,
} from "api-calls/storage/imageLimits";

// Seam under test: the client-side size checks every upload path uses. The
// 10 MB limit matches the storage server's own file size limit; homebrew
// images have their own 5 MB bucket. Only the refusal text and the limits
// are specified here; what the storage server enforces is covered by the
// storage live tests.
const MB = 1024 * 1024;

describe("image upload limits", () => {
  it("accepts a 9 MB image and refuses an 11 MB one naming the 10 MB limit", () => {
    expect(imageSizeError(9 * MB)).toBeNull();
    expect(imageSizeError(11 * MB)).toMatch(/10 MB/);
    expect(MAX_FILE_SIZE).toBe(10 * MB);
    expect(MAX_FILE_SIZE_LABEL).toBe("10 MB");
  });

  it("recognises the shared refusal an upload throws, and nothing else", () => {
    expect(
      imageSizeRefusalMessage(new Error(imageSizeError(11 * MB) as string))
    ).toBe("Image must be smaller than 10 MB in size.");
    expect(imageSizeRefusalMessage(new Error("storage down"))).toBeNull();
    expect(
      imageSizeRefusalMessage("Image must be smaller than 10 MB in size.")
    ).toBeNull();
    expect(imageSizeRefusalMessage(undefined)).toBeNull();
  });

  it("refuses a homebrew image over its own 5 MB limit", () => {
    expect(homebrewImageSizeError(5 * MB)).toBeNull();
    expect(homebrewImageSizeError(6 * MB)).toMatch(/5 MB/);
    expect(MAX_HOMEBREW_IMAGE_SIZE).toBe(5 * MB);
    expect(MAX_HOMEBREW_IMAGE_LABEL).toBe("5 MB");
  });
});
