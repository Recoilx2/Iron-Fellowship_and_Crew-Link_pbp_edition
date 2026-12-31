import { readFileSync } from "node:fs";
import { test, expect } from "./test";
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
import { shareAdventure } from "./adventureSharing";

/**
 * A playset exports to a zip with its images (#385, spec #250): the
 * creator's Export download holds `manifest.json`, a schema-version-1
 * `playset.json` carrying the location (with its notes), the NPC, the
 * lore entry, the random table, the plot steps, the content filter and
 * the stored image files -- the location's image and map background and
 * the NPC's portrait. Another signed-in user sees no Export at all.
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
const loreName = `E2E Export Vault ${stamp}`;
const harbourFilename = "harbour.png";
const mapFilename = "map.png";
const portraitFilename = "portrait.png";
const contentFilter = {
  presetId: "no-supernatural",
  lines: ["!asset:** [sundered_isles.supernatural=true]"],
};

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
  let loreId: string;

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
        content_filter: contentFilter,
      })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    playsetId = playset.data!.id;
    await shareAdventure(config, playsetId);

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

    const lore = await creator.client
      .from("playset_lore")
      .insert({
        playset_id: playsetId,
        name: loreName,
        shared_with_players: false,
        tags: ["harbour", "old"],
      })
      .select("id")
      .single();
    failOn("lore", lore.error?.message);
    loreId = lore.data!.id;

    // The location's public note and GM-only note, with contents.
    const locPublicNoteId = crypto.randomUUID();
    const locPublicNote = await creator.client.from("playset_notes").insert({
      id: locPublicNoteId,
      playset_id: playsetId,
      location_id: locationId,
      gm_only: false,
    });
    failOn("location public note", locPublicNote.error?.message);
    const locPublicContent = await creator.client
      .from("playset_note_contents")
      .insert({
        note_id: locPublicNoteId,
        content: noteContentBase64("Harbour public note"),
      });
    failOn("location public note content", locPublicContent.error?.message);

    const locGmNoteId = crypto.randomUUID();
    const locGmNote = await creator.client.from("playset_notes").insert({
      id: locGmNoteId,
      playset_id: playsetId,
      location_id: locationId,
      gm_only: true,
    });
    failOn("location GM note", locGmNote.error?.message);
    const locGmContent = await creator.client
      .from("playset_note_contents")
      .insert({
        note_id: locGmNoteId,
        content: noteContentBase64("Harbour GM-only note"),
      });
    failOn("location GM note content", locGmContent.error?.message);

    // The lore entry's public and GM-only notes, with contents.
    const lorePublicNoteId = crypto.randomUUID();
    const lorePublicNote = await creator.client.from("playset_notes").insert({
      id: lorePublicNoteId,
      playset_id: playsetId,
      lore_id: loreId,
      gm_only: false,
    });
    failOn("lore public note", lorePublicNote.error?.message);
    const lorePublicContent = await creator.client
      .from("playset_note_contents")
      .insert({
        note_id: lorePublicNoteId,
        content: noteContentBase64("Vault public note"),
      });
    failOn("lore public note content", lorePublicContent.error?.message);

    const loreGmNoteId = crypto.randomUUID();
    const loreGmNote = await creator.client.from("playset_notes").insert({
      id: loreGmNoteId,
      playset_id: playsetId,
      lore_id: loreId,
      gm_only: true,
    });
    failOn("lore GM note", loreGmNote.error?.message);
    const loreGmContent = await creator.client
      .from("playset_note_contents")
      .insert({
        note_id: loreGmNoteId,
        content: noteContentBase64("Vault GM-only note"),
      });
    failOn("lore GM note content", loreGmContent.error?.message);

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

    const step1 = await creator.client
      .from("playset_plot_steps")
      .insert({
        playset_id: playsetId,
        title: "The bell tolls",
        summary: "Everyone gathers.",
        details: "Miri rings it herself.",
        sort_order: 10,
        done: true,
      });
    failOn("plot step 1", step1.error?.message);

    const step2 = await creator.client
      .from("playset_plot_steps")
      .insert({
        playset_id: playsetId,
        title: "The fleet sails",
        summary: "The harbour empties.",
        details: "Only the GM knows.",
        sort_order: 20,
        done: false,
      });
    failOn("plot step 2", step2.error?.message);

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
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();

    // Export sits in the More actions menu (#734), and the download
    // is named adventure-<name>-<date>.zip.
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Export" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^adventure-e2e-export-playset-\d+-\d{8}-\d{4}\.zip$/
    );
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
      playset: {
        name: string;
        introduction: string;
        content_filter: unknown;
      };
      locations: Array<{
        name: string;
        publicNote: { contentBase64: string | null } | null;
        gmOnlyNote: { contentBase64: string | null } | null;
        images: string[];
      }>;
      npcs: Array<{ name: string }>;
      lore: Array<{
        name: string;
        publicNote: { contentBase64: string | null } | null;
        gmOnlyNote: { contentBase64: string | null } | null;
      }>;
      randomTables: Array<{ name: string; shared_with_players: boolean }>;
      plotSteps: Array<{
        title: string;
        summary: string;
        details: string;
        sort_order: number;
        done: boolean;
      }>;
    };
    expect(doc.schemaVersion).toBe(1);
    expect(doc.playset.name).toBe(playsetName);
    expect(doc.playset.introduction).toContain("E2E export introduction");
    // The content filter rides into the export (#488).
    expect(doc.playset.content_filter).toEqual(contentFilter);

    // The location carries its public and GM-only notes and its images.
    expect(doc.locations).toHaveLength(1);
    expect(doc.locations[0].name).toBe(locationName);
    expect(doc.locations[0].publicNote?.contentBase64).toBeTruthy();
    expect(doc.locations[0].gmOnlyNote?.contentBase64).toBeTruthy();
    expect(doc.locations[0].images).toEqual([
      `images/locations/${locationId}/${harbourFilename}`,
      `images/locations/${locationId}/${mapFilename}`,
    ]);

    expect(doc.npcs).toHaveLength(1);
    expect(doc.npcs[0].name).toBe(npcName);

    // The lore entry carries its public and GM-only notes.
    expect(doc.lore).toHaveLength(1);
    expect(doc.lore[0].name).toBe(loreName);
    expect(doc.lore[0].publicNote?.contentBase64).toBeTruthy();
    expect(doc.lore[0].gmOnlyNote?.contentBase64).toBeTruthy();

    expect(doc.randomTables).toHaveLength(1);
    expect(doc.randomTables[0]).toMatchObject({
      name: "Weather",
      shared_with_players: false,
    });

    // Plot steps export in story order with their details and done flags.
    expect(doc.plotSteps).toHaveLength(2);
    expect(doc.plotSteps.map((s) => s.title)).toEqual([
      "The bell tolls",
      "The fleet sails",
    ]);
    expect(doc.plotSteps.map((s) => s.sort_order)).toEqual([10, 20]);
    expect(doc.plotSteps.map((s) => s.done)).toEqual([true, false]);
    expect(doc.plotSteps[0].details).toBe("Miri rings it herself.");
  });

  test("another signed-in user sees no Export", async ({ page }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Export playset" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "More actions" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("menuitem", { name: "Export" })
    ).toHaveCount(0);
  });
});
