import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Seam under test: the client-side size checks every world, location, NPC,
// lore and portrait upload path uses. The limit follows the deployment's
// image size setting (VITE_CHAT_IMAGE_MAX_MB, default 10 MB) -- the same
// setting the storage server derives its file size limit from -- so the
// browser and the server refuse the same files. Homebrew images keep their
// own 5 MB bucket cap. Only the refusal text and the limits are specified
// here; what the storage server enforces is covered by the storage live
// tests. That the pickers themselves refuse through this helper is covered
// by the picker behaviour tests in
// components/features/worlds/__tests__/imagePickerLimits.test.tsx, and that
// a post-shrink refusal thrown by an upload is recognised for the pickers
// to show is covered below and by postShrinkImageRefusal.test.tsx.
const MB = 1024 * 1024;

describe("image upload limits", () => {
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
    return import("api-calls/storage/imageLimits");
  }

  it("defaults to 10 MB and refuses an image over it naming the limit", async () => {
    const { imageSizeError, MAX_FILE_SIZE, MAX_FILE_SIZE_LABEL } =
      await loadWithEnv({});
    expect(MAX_FILE_SIZE).toBe(10 * MB);
    expect(MAX_FILE_SIZE_LABEL).toBe("10 MB");
    expect(imageSizeError(9 * MB)).toBeNull();
    expect(imageSizeError(10 * MB)).toBeNull();
    expect(imageSizeError(10 * MB + 1)).toBe(
      "Image must be smaller than 10 MB in size."
    );
  });

  it("follows a smaller deployment setting instead of accepting files the server refuses", async () => {
    const { imageSizeError, MAX_FILE_SIZE, MAX_FILE_SIZE_LABEL } =
      await loadWithEnv({ VITE_CHAT_IMAGE_MAX_MB: "5" });
    expect(MAX_FILE_SIZE).toBe(5 * MB);
    expect(MAX_FILE_SIZE_LABEL).toBe("5 MB");
    expect(imageSizeError(5 * MB)).toBeNull();
    // The reported bug: a 7 MB upload on a 5 MB deployment was accepted by
    // the browser and then refused by the storage server.
    expect(imageSizeError(7 * MB)).toBe(
      "Image must be smaller than 5 MB in size."
    );
  });

  it("follows a larger deployment setting for the bytes and the label", async () => {
    const { imageSizeError, MAX_FILE_SIZE, MAX_FILE_SIZE_LABEL } =
      await loadWithEnv({ VITE_CHAT_IMAGE_MAX_MB: "25" });
    expect(MAX_FILE_SIZE).toBe(25 * MB);
    expect(MAX_FILE_SIZE_LABEL).toBe("25 MB");
    expect(imageSizeError(11 * MB)).toBeNull();
    expect(imageSizeError(25 * MB)).toBeNull();
    expect(imageSizeError(25 * MB + 1)).toMatch(/25 MB/);
  });

  it("falls back to the 10 MB default on a missing or broken deployment value", async () => {
    for (const value of ["", "huge", "0", "-4", "5abc", "5.9"]) {
      const { MAX_FILE_SIZE, MAX_FILE_SIZE_LABEL } = await loadWithEnv({
        VITE_CHAT_IMAGE_MAX_MB: value,
      });
      expect(MAX_FILE_SIZE).toBe(10 * MB);
      expect(MAX_FILE_SIZE_LABEL).toBe("10 MB");
      vi.resetModules();
      vi.unstubAllEnvs();
    }
  });

  it("recognises the shared refusal an upload throws, and nothing else", async () => {
    const { imageSizeError, imageSizeRefusalMessage } = await loadWithEnv({});
    expect(
      imageSizeRefusalMessage(new Error(imageSizeError(11 * MB) as string))
    ).toBe("Image must be smaller than 10 MB in size.");
    expect(imageSizeRefusalMessage(new Error("storage down"))).toBeNull();
    expect(
      imageSizeRefusalMessage("Image must be smaller than 10 MB in size.")
    ).toBeNull();
    expect(imageSizeRefusalMessage(undefined)).toBeNull();
  });

  it("shows an upload's size refusal through the caller's reporter, and nothing else", async () => {
    const { imageSizeError, showImageSizeRefusal } = await loadWithEnv({});
    const shown: string[] = [];
    const showError = (message: string) => shown.push(message);

    showImageSizeRefusal(
      showError,
      new Error(imageSizeError(11 * MB) as string)
    );
    expect(shown).toEqual(["Image must be smaller than 10 MB in size."]);

    showImageSizeRefusal(showError, new Error("storage down"));
    showImageSizeRefusal(showError, "Image must be smaller than 10 MB in size.");
    showImageSizeRefusal(showError, undefined);
    expect(shown).toEqual(["Image must be smaller than 10 MB in size."]);
  });

  it("refuses a homebrew image over its own 5 MB limit whatever the deployment setting", async () => {
    const {
      homebrewImageSizeError,
      MAX_HOMEBREW_IMAGE_SIZE,
      MAX_HOMEBREW_IMAGE_LABEL,
    } = await loadWithEnv({ VITE_CHAT_IMAGE_MAX_MB: "25" });
    expect(homebrewImageSizeError(5 * MB)).toBeNull();
    expect(homebrewImageSizeError(6 * MB)).toMatch(/5 MB/);
    expect(MAX_HOMEBREW_IMAGE_SIZE).toBe(5 * MB);
    expect(MAX_HOMEBREW_IMAGE_LABEL).toBe("5 MB");
  });
});
