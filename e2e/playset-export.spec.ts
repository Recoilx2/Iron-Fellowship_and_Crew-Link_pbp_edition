import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import JSZip from "jszip";
import {
  adminClient,
  createPerson,
  deletePerson,
  noteContentBase64,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * A playset exports to a zip with its images (#385, spec #250): the
 * creator's Export download holds `manifest.json`, a schema-version-1
 * `playset.json` carrying the location (with its notes), the NPC and
 * the random table as seeded, and the stored image files -- the
 * location's image and map background and the NPC's portrait. Another
 * signed-in user sees no Export at all.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const tinypng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);
const playsetName = `E2E Export Playset ${stamp}`;
const locationName = `E2E Export Harbour ${stamp}`;
const npcName = `E2E Export Keeper ${stamp}`;
const harbourFilename = "harbour.png";
const mapFilename = "map.png";
const portraitFilename = "portrait.png";

function failOn(what: string, message: string | undefined) {
  if (message) {
    throw new Error(`e2e: could not insert ${what}: ${message}`);
  }
}

test.describe("playset export", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId: string;
  let locationId: string;
  let npcId: string;

  async function uploadPlaysetImage(itemId: string, filename: string) {
    const { error } = await creator.client.storage
      .from("playset-images")
      .upload(
        `${playsetId}/${itemId}/${filename}`,
        new Blob([tinypng], { type: "image/png" }),
        { contentType: "image/png", upsert: true }
      );
    failOn("playset image", error?.message);
  }

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-export-creator");
    otherPerson = await createPerson(config, "e2e-playset-export-other");

    const playset = await creator.client
      .from("playsets")
      .insert({
        name: playsetName,
        creator: creator.userId,
        introduction: `E2E export introduction ${stamp}`,
      })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    playsetId = playset.data!.id;

    const location = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: locationName,
        shared_with_players: true,
        image_filenames: [harbourFilename],
        map_background_image_filename: mapFilename,
      })
      .select("id")
      .single();
    failOn("location", location.error?.message);
    locationId = location.data!.id;

    const npc = await creator.client
      .from("playset_npcs")
      .insert({
        playset_id: playsetId,
        name: npcName,
        shared_with_players: true,
        image_filenames: [portraitFilename],
      })
      .select("id")
      .single();
    failOn("NPC", npc.error?.message);
    npcId = npc.data!.id;

    const noteId = crypto.randomUUID();
    const note = await creator.client.from("playset_notes").insert({
      id: noteId,
      playset_id: playsetId,
      location_id: locationId,
      gm_only: false,
    });
    failOn("note", note.error?.message);
    const content = await creator.client
      .from("playset_note_contents")
      .insert({ note_id: noteId, content: noteContentBase64("Harbour note") });
    failOn("note content", content.error?.message);

    const table = await creator.client
      .from("playset_random_tables")
      .insert({
        playset_id: playsetId,
        name: "Weather",
        shared_with_players: false,
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      });
    failOn("random table", table.error?.message);

    await uploadPlaysetImage(locationId, harbourFilename);
    await uploadPlaysetImage(locationId, mapFilename);
    await uploadPlaysetImage(npcId, portraitFilename);
  });

  test.afterAll(async () => {
    if (config && playsetId) {
      const admin = adminClient(config);
      const paths: string[] = [];
      const { data: folders } = await admin.storage
        .from("playset-images")
        .list(playsetId, { limit: 100 });
      for (const folder of folders ?? []) {
        const { data: files } = await admin.storage
          .from("playset-images")
          .list(`${playsetId}/${folder.name}`, { limit: 100 });
        for (const file of files ?? []) {
          paths.push(`${playsetId}/${folder.name}/${file.name}`);
        }
      }
      if (paths.length > 0) {
        await admin.storage.from("playset-images").remove(paths);
      }
      await admin.from("playsets").delete().eq("id", playsetId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("the creator exports a zip listing playset.json and its images", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(page.getByLabel("Playset name")).toHaveValue(playsetName);

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export playset" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain(".zip");
    const path = await download.path();
    if (!path) {
      throw new Error("e2e: export produced no download file");
    }

    const zip = await JSZip.loadAsync(readFileSync(path));
    const names = Object.keys(zip.files)
      .filter((name) => !name.endsWith("/"))
      .sort();
    expect(names).toEqual(
      [
        "manifest.json",
        "playset.json",
        `images/locations/${locationId}/${harbourFilename}`,
        `images/locations/${locationId}/${mapFilename}`,
        `images/npcs/${npcId}/${portraitFilename}`,
      ].sort()
    );

    const manifest = JSON.parse(
      await zip.file("manifest.json")!.async("string")
    ) as { source: { type: string; id: string } };
    expect(manifest.source).toEqual({ type: "playset", id: playsetId });

    const doc = JSON.parse(
      await zip.file("playset.json")!.async("string")
    ) as {
      schemaVersion: number;
      playset: { name: string; introduction: string };
      locations: Array<{ name: string; publicNote: unknown; images: string[] }>;
      npcs: Array<{ name: string }>;
      randomTables: Array<{ name: string; shared_with_players: boolean }>;
    };
    expect(doc.schemaVersion).toBe(1);
    expect(doc.playset.name).toBe(playsetName);
    expect(doc.playset.introduction).toContain("E2E export introduction");
    expect(doc.locations[0].name).toBe(locationName);
    expect(doc.locations[0].publicNote).not.toBeNull();
    expect(doc.locations[0].images).toEqual([
      `images/locations/${locationId}/${harbourFilename}`,
      `images/locations/${locationId}/${mapFilename}`,
    ]);
    expect(doc.npcs[0].name).toBe(npcName);
    expect(doc.randomTables[0]).toMatchObject({
      name: "Weather",
      shared_with_players: false,
    });
  });

  test("another signed-in user sees no Export", async ({ page }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Export playset" })
    ).toHaveCount(0);
  });
});
