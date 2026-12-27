import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * Dropped files on the shared drop target (ticket #723, spec #707): an
 * image dropped on a world NPC's picture picker lands on the NPC as
 * picking the same file would, an image dropped on a location's map
 * options control sets the map background, and a dropped text file is
 * refused in plain words with nothing uploaded. The drop target's own
 * checks are covered by its unit tests; the browser proves what a user
 * sees on screen.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

// A 1x1 PNG: small enough to inline, real enough to upload.
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

interface DropFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/**
 * Delivers a file drag to the target the way the browser does: a
 * DataTransfer holding the file, then the named drag events on the
 * element. The helper lives in this spec -- ticket #723 keeps its browser
 * helpers out of e2e/fixtures.ts.
 */
async function dispatchDragEvents(
  target: Locator,
  file: DropFile,
  types: string[]
): Promise<void> {
  await target.evaluate(
    (
      element,
      data: { name: string; mimeType: string; base64: string; types: string[] }
    ) => {
      const binary = atob(data.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([bytes], data.name, { type: data.mimeType })
      );
      for (const type of data.types) {
        element.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer,
          })
        );
      }
    },
    {
      name: file.name,
      mimeType: file.mimeType,
      base64: file.buffer.toString("base64"),
      types,
    }
  );
}

const pngFile: DropFile = {
  name: "dropped.png",
  mimeType: "image/png",
  buffer: tinyPng,
};

const textFile: DropFile = {
  name: "notes.txt",
  mimeType: "text/plain",
  buffer: Buffer.from("not a picture"),
};

test.describe("world upload drop target", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let campaignId: string;
  let worldId: string;
  let npcId: string;
  let refuseNpcId: string;
  const campaignName = `E2E Drop Campaign ${Date.now()}`;
  const worldName = `E2E Drop World ${Date.now()}`;
  const npcName = `E2E Drop NPC ${Date.now()}`;
  const refuseNpcName = `E2E Drop Refusal NPC ${Date.now()}`;
  const locationName = `E2E Drop Location ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-drop-target");
    // A linked campaign puts the world's rows on the campaign broadcast
    // topics, so an uploaded image reaches the page over realtime instead
    // of waiting for the listener's reconcile timer.
    campaignId = await createCampaignAs(gm, campaignName);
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
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }
    npcId = crypto.randomUUID();
    const { error: npcError } = await gm.client.from("world_npcs").insert({
      id: npcId,
      world_id: worldId,
      name: npcName,
      shared_with_players: true,
    });
    if (npcError) {
      throw new Error(`e2e: could not create NPC: ${npcError.message}`);
    }
    refuseNpcId = crypto.randomUUID();
    const { error: refuseNpcError } = await gm.client
      .from("world_npcs")
      .insert({
        id: refuseNpcId,
        world_id: worldId,
        name: refuseNpcName,
        shared_with_players: true,
      });
    if (refuseNpcError) {
      throw new Error(
        `e2e: could not create refusal NPC: ${refuseNpcError.message}`
      );
    }
    const { error: locationError } = await gm.client
      .from("world_locations")
      .insert({
        world_id: worldId,
        name: locationName,
        shared_with_players: true,
        show_map: true,
      });
    if (locationError) {
      throw new Error(
        `e2e: could not create location: ${locationError.message}`
      );
    }
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (worldId) {
      // Best effort: the test stack is torn down after the run anyway.
      await gm.client.from("worlds").delete().eq("id", worldId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  /** Opens the NPC's page from the world's NPCs tab and its picture picker. */
  async function openNpcPicturePicker(
    page: Page,
    name: string
  ): Promise<void> {
    await expect(page.getByText(name)).toBeVisible();
    await page.getByText(name).first().click();
    // The header's add-image button, the first in document order (the same
    // seam the image-picker unit tests use).
    const addImage = page
      .locator('button:has(svg[data-testid="AddPhotoAlternateIcon"])')
      .first();
    await expect(addImage).toBeVisible();
    await addImage.click();
    await expect(page.getByRole("dialog")).toBeVisible();
  }

  test("dropping an image on an NPC's picture picker adds it as picking would", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=npcs`);
    await openNpcPicturePicker(page, npcName);

    const dialog = page.getByRole("dialog");
    const zone = dialog.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();
    await expect(
      dialog.getByText("Drop a picture here or choose a file")
    ).toBeVisible();

    // Dragging over highlights the target; dropping clears the highlight.
    await dispatchDragEvents(zone, pngFile, ["dragenter", "dragover"]);
    await expect(zone).toHaveAttribute("data-drag-over", "true");
    await dispatchDragEvents(zone, pngFile, ["drop"]);
    await expect(zone).toHaveAttribute("data-drag-over", "false");
    await expect(dialog.getByRole("alert")).toHaveCount(0);

    // The dropped file goes down the picked-file path: the upload lands and
    // the NPC shows the picture once the dialog closes.
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.locator("#image")).toHaveCSS(
      "background-image",
      /blob:/,
      { timeout: 15000 }
    );
    await expect
      .poll(async () => {
        const { data } = await gm.client
          .from("world_npcs")
          .select("image_filenames")
          .eq("id", npcId)
          .single();
        return (data?.image_filenames as string[] | null) ?? [];
      })
      .toHaveLength(1);
  });

  test("dropping an image on the map options control sets the map background", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=locations`);
    await expect(page.getByText(locationName)).toBeVisible();
    await page.getByText(locationName).first().click();

    const group = page.getByRole("group", { name: "Map background upload" });
    const zone = group.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();
    await expect(
      group.getByText("Drop a picture here or choose a file")
    ).toBeVisible();

    await dispatchDragEvents(zone, pngFile, ["dragenter", "dragover"]);
    await expect(zone).toHaveAttribute("data-drag-over", "true");
    await dispatchDragEvents(zone, pngFile, ["drop"]);
    await expect(zone).toHaveAttribute("data-drag-over", "false");
    await expect(group.getByRole("alert")).toHaveCount(0);

    // The uploaded bytes load back as the map's background image.
    await expect(page.locator('svg image[href^="blob:"]')).toBeVisible();
  });

  test("dropping a text file on the picture picker shows the plain reason and uploads nothing", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=npcs`);
    await openNpcPicturePicker(page, refuseNpcName);

    const dialog = page.getByRole("dialog");
    const zone = dialog.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();

    await dispatchDragEvents(zone, textFile, [
      "dragenter",
      "dragover",
      "drop",
    ]);

    // The refusal sits directly under the control, in plain words.
    await expect(dialog.getByRole("alert")).toHaveText(
      "That file is a text file; pick a PNG, JPEG or WebP picture"
    );
    await expect(zone).toHaveAttribute("data-drag-over", "false");

    // Nothing was uploaded: no picture on the NPC, no image file on the row.
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.locator("#image")).toHaveCount(0);
    const { data } = await gm.client
      .from("world_npcs")
      .select("image_filenames")
      .eq("id", refuseNpcId)
      .single();
    expect((data?.image_filenames as string[] | null) ?? []).toHaveLength(0);
  });

  test("the drop target is at least 44 px high and fits a 390x844 screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=npcs`);
    await openNpcPicturePicker(page, refuseNpcName);

    const dialog = page.getByRole("dialog");
    const zone = dialog.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();

    // A one-shot boundingBox() read is banned in e2e (it can race a
    // re-render and return null), so poll getBoundingClientRect reads.
    await expect
      .poll(() =>
        zone.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.height >= 44;
        })
      )
      .toBe(true);
    await expect
      .poll(() =>
        dialog
          .getByRole("group", { name: "Picture upload" })
          .evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= window.innerWidth;
          })
      )
      .toBe(true);
  });
});
