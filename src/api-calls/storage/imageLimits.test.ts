import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Seam under test: the client-side size checks every world, location, NPC,
// lore and portrait upload path uses. The limit follows the deployment's
// image size setting (VITE_CHAT_IMAGE_MAX_MB, default 10 MB) -- the same
// setting the storage server derives its file size limit from -- so the
// browser and the server refuse the same files. Homebrew images keep their
// own 5 MB bucket cap. Only the refusal text and the limits are specified
// here; what the storage server enforces is covered by the storage live
// tests.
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
    for (const value of ["", "huge", "0", "-4"]) {
      const { MAX_FILE_SIZE, MAX_FILE_SIZE_LABEL } = await loadWithEnv({
        VITE_CHAT_IMAGE_MAX_MB: value,
      });
      expect(MAX_FILE_SIZE).toBe(10 * MB);
      expect(MAX_FILE_SIZE_LABEL).toBe("10 MB");
      vi.resetModules();
      vi.unstubAllEnvs();
    }
  });

  it("keeps the world and portrait selection caps on the deployment setting", async () => {
    vi.stubEnv("VITE_CHAT_IMAGE_MAX_MB", "5");
    const {
      MAX_WORLD_IMAGE_SELECTION_BYTES,
      MAX_WORLD_IMAGE_SELECTION_LABEL,
    } = await import("api-calls/world/worldImageStorage");
    const { MAX_PORTRAIT_SELECTION_BYTES, MAX_PORTRAIT_SELECTION_LABEL } =
      await import("api-calls/character/portraitStorage");
    expect(MAX_WORLD_IMAGE_SELECTION_BYTES).toBe(5 * MB);
    expect(MAX_WORLD_IMAGE_SELECTION_LABEL).toBe("5 MB");
    expect(MAX_PORTRAIT_SELECTION_BYTES).toBe(5 * MB);
    expect(MAX_PORTRAIT_SELECTION_LABEL).toBe("5 MB");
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

// The five pickers that check a file's size before handing it to an upload
// path: the map background menu, the location, lore and NPC pages and the
// shared image editor dialog. Each must refuse through the shared
// imageSizeError() above, so its limit and message cannot drift from the
// deployment setting again. The shared message itself is proved by the
// limit tests; this guard proves every picker is wired to it.
const PICKERS = [
  "../../components/features/worlds/Locations/LocationMap/MapOverflowOptionsMenu.tsx",
  "../../components/features/worlds/Locations/OpenLocation.tsx",
  "../../components/features/worlds/Lore/OpenLore.tsx",
  "../../components/features/worlds/NPCSection/OpenNPC.tsx",
  "../../components/features/worlds/common/ImageEditorDialog.tsx",
];

describe("image pickers", () => {
  for (const picker of PICKERS) {
    const name = picker.split("/").pop();
    it(`${name} refuses an over-limit file through the shared imageSizeError`, () => {
      const source = readFileSync(new URL(picker, import.meta.url), "utf8");
      expect(source).toMatch(
        /import\s*\{[^}]*\bimageSizeError\b[^}]*\}\s*from\s*"api-calls\/storage\/imageLimits"/s
      );
      expect(source).toMatch(/imageSizeError\(\s*(file|files\[0\])\.size\s*\)/);
      expect(source).not.toContain("File is too large. The max file size is");
      expect(source).not.toContain("MAX_FILE_SIZE");
    });
  }
});
