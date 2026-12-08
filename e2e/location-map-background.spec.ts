import { test, expect } from "@playwright/test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * A location's map background as a GM sees it (ticket #256): the picker
 * accepts a 9 MB image, uploads it, and the map shows the chosen background.
 * The 10 MB client limit matches the storage server's own limit; the size
 * checks themselves are covered by the Vitest tests. The browser only proves
 * what a user sees on screen.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

// A real uncompressed BMP: 1800 x 1750 at 24 bits is 9,450,054 bytes (about
// 9 MB), under the 10 MB limit. A solid grey keeps the file quick to decode;
// BMP is uncompressed, so its size comes from its dimensions.
function nineMegabyteBmp(): Buffer {
  const width = 1800;
  const height = 1750;
  const rowBytes = width * 3;
  const size = 54 + rowBytes * height;
  const buffer = Buffer.alloc(size);
  buffer.write("BM", 0, "ascii");
  buffer.writeUInt32LE(size, 2); // file size
  buffer.writeUInt32LE(54, 10); // pixel data offset
  buffer.writeUInt32LE(40, 14); // DIB header size
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22);
  buffer.writeUInt16LE(1, 26); // planes
  buffer.writeUInt16LE(24, 28); // bits per pixel
  buffer.writeUInt32LE(0, 30); // no compression
  buffer.writeUInt32LE(rowBytes * height, 34); // pixel data size
  for (let i = 54; i < size; i += 3) {
    buffer[i] = 0x40;
    buffer[i + 1] = 0x40;
    buffer[i + 2] = 0x40;
  }
  return buffer;
}

test.describe("location map background", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let worldId: string;
  const worldName = `E2E Map World ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-map-background");
    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: worldName,
      setting_key: "ironlands",
      owner_ids: [gm.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    const { error } = await gm.client
      .from("world_locations")
      .insert({
        world_id: worldId,
        name: "E2E Map Location",
        shared_with_players: true,
        show_map: true,
      })
      .select("id")
      .single();
    if (error) {
      throw new Error(`e2e: could not create location: ${error.message}`);
    }
  });

  test.afterAll(async () => {
    if (worldId) {
      // Best effort: the test stack is torn down after the run anyway.
      await gm.client.from("worlds").delete().eq("id", worldId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("a 9 MB map background uploads and shows on the map", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await signInAs(
        page,
        config,
        gm,
        `/worlds/${worldId}?tab=locations`
      );

      // The location card opens the location, whose map is on.
      await expect(page.getByText("E2E Map Location")).toBeVisible();
      await page.getByText("E2E Map Location").click();
      const mapOptions = page.getByRole("button", { name: "Map Options" });
      await expect(mapOptions).toBeVisible();

      // The GM picks the 9 MB file through the map's own menu.
      await mapOptions.click();
      const chooserPromise = page.waitForEvent("filechooser");
      await page
        .getByRole("menuitem", { name: "Upload Background Image" })
        .click();
      const chooser = await chooserPromise;
      await chooser.setFiles({
        name: "map.bmp",
        mimeType: "image/bmp",
        buffer: nineMegabyteBmp(),
      });

      // The uploaded bytes load back as the map's background image.
      await expect(page.locator('svg image[href^="blob:"]')).toBeVisible();
      await mapOptions.click();
      await expect(
        page.getByRole("menuitem", { name: "Replace Background Image" })
      ).toBeVisible();
    } finally {
      await context.close().catch(() => {});
    }
  });
});
