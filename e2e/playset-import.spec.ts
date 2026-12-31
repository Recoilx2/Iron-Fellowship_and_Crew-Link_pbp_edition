import { test, expect } from "./test";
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
 * Importing a playset zip creates a new playset for the importer
 * (#386, spec #250): the creator exports a playset with a location
 * (its hex map holding a child location, its image and map
 * background, a note and GM details) and an NPC whose last location
 * is the child; another signed-in user imports that zip on the
 * Adventures page and gets their own copy showing the same map,
 * image and note, links remapped to the copies. The original is
 * untouched. A file that is not a playset zip is refused on the
 * page and creates nothing for the importer.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const tinypng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);
const playsetName = `E2E Import Playset ${stamp}`;
const parentName = `E2E Import Harbour ${stamp}`;
const childName = `E2E Import Lighthouse ${stamp}`;
const npcName = `E2E Import Keeper ${stamp}`;
const harbourFilename = "harbour.png";
const mapFilename = "map.png";
const portraitFilename = "portrait.png";
const descriptorText = `E2E import descriptor ${stamp}`;
const noteText = `E2E import harbour note ${stamp}`;
const gmNoteText = `E2E import GM-only note ${stamp}`;

function failOn(what: string, message: string | undefined) {
  if (message) {
    throw new Error(`e2e: could not insert ${what}: ${message}`);
  }
}

test.describe("playset import", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let importer: E2EPerson;
  let playsetId: string;
  let parentId: string;
  let childId: string;
  let importedId: string | undefined;
  let noteContent: string;

  async function uploadAsCreator(itemId: string, filename: string) {
    const { error } = await creator.client.storage
      .from("playset-images")
      .upload(`${playsetId}/${itemId}/${filename}`, new Blob([tinypng], { type: "image/png" }), {
        contentType: "image/png",
        upsert: true,
      });
    failOn("playset image", error?.message);
  }

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-import-creator");
    importer = await createPerson(config, "e2e-playset-import-importer");

    const playset = await creator.client
      .from("playsets")
      .insert({
        name: playsetName,
        creator: creator.userId,
        introduction: `E2E import introduction ${stamp}`,
      })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    playsetId = playset.data!.id;
    await shareAdventure(config, playsetId);

    // The child's id is known before either row lands, so the
    // parent's hex map can name it from the start.
    childId = crypto.randomUUID();
    const parent = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: parentName,
        shared_with_players: true,
        image_filenames: [harbourFilename],
        map: { "0": { "0": { type: "location", locationIds: [childId] } } },
        map_rows: 1,
        map_cols: 1,
        map_hex_size: 20,
        map_background_image_filename: mapFilename,
        map_background_image_fit: "contain",
        show_map: true,
      })
      .select("id")
      .single();
    failOn("location", parent.error?.message);
    parentId = parent.data!.id;

    const child = await creator.client
      .from("playset_locations")
      .insert({
        id: childId,
        playset_id: playsetId,
        name: childName,
        parent_location_id: parentId,
        shared_with_players: true,
      })
      .select("id")
      .single();
    failOn("child location", child.error?.message);

    const gmDetails = await creator.client
      .from("playset_location_gm_details")
      .insert({ location_id: parentId, descriptor: descriptorText });
    failOn("GM details", gmDetails.error?.message);

    noteContent = noteContentBase64(noteText);
    const noteId = crypto.randomUUID();
    failOn(
      "note",
      (
        await creator.client.from("playset_notes").insert({
          id: noteId,
          playset_id: playsetId,
          location_id: parentId,
          gm_only: false,
        })
      ).error?.message
    );
    failOn(
      "note content",
      (
        await creator.client
          .from("playset_note_contents")
          .insert({ note_id: noteId, content: noteContent })
      ).error?.message
    );

    const gmNoteId = crypto.randomUUID();
    failOn(
      "GM-only note",
      (
        await creator.client.from("playset_notes").insert({
          id: gmNoteId,
          playset_id: playsetId,
          location_id: parentId,
          gm_only: true,
        })
      ).error?.message
    );
    failOn(
      "GM-only note content",
      (
        await creator.client
          .from("playset_note_contents")
          .insert({ note_id: gmNoteId, content: noteContentBase64(gmNoteText) })
      ).error?.message
    );

    const npcId = crypto.randomUUID();
    failOn(
      "NPC",
      (
        await creator.client.from("playset_npcs").insert({
          id: npcId,
          playset_id: playsetId,
          name: npcName,
          shared_with_players: true,
          image_filenames: [portraitFilename],
          last_location_id: childId,
        })
      ).error?.message
    );

    await uploadAsCreator(parentId, harbourFilename);
    await uploadAsCreator(parentId, mapFilename);
    await uploadAsCreator(npcId, portraitFilename);
  });

  test.afterAll(async () => {
    const admin = adminClient(config);
    for (const id of [playsetId, importedId]) {
      if (!id) {
        continue;
      }
      const paths: string[] = [];
      const { data: folders } = await admin.storage
        .from("playset-images")
        .list(id, { limit: 100 });
      for (const folder of folders ?? []) {
        const { data: files } = await admin.storage
          .from("playset-images")
          .list(`${id}/${folder.name}`, { limit: 100 });
        for (const file of files ?? []) {
          paths.push(`${id}/${folder.name}/${file.name}`);
        }
      }
      if (paths.length > 0) {
        await admin.storage.from("playset-images").remove(paths);
      }
      await admin.from("playsets").delete().eq("id", id);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (importer) {
      await deletePerson(config, importer.userId).catch(() => {});
    }
  });

  test("exporting as the creator and importing as another user creates their own copy with the same map, image and note", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Export" }).click();
    const download = await downloadPromise;
    const zipPath = await download.path();
    if (!zipPath) {
      throw new Error("e2e: export produced no download file");
    }

    await signInAs(page, config, importer, "/adventures");
    await page
      .getByLabel("Import adventure file")
      .setInputFiles(zipPath);

    // Wait for the import to finish before navigating anywhere:
    // the new playset row is created first, while the GM details,
    // notes and images land in later steps, so leaving this page
    // as soon as the row exists would cancel the rest of the
    // import. The Import button is disabled while importing and
    // re-enables in the import handler's finally block.
    const importButton = page.getByRole("button", {
      name: "Import adventure",
    });
    await expect(importButton).toBeDisabled();
    await expect(importButton).toBeEnabled({ timeout: 30_000 });

    // The import lands a playset the importer created.
    await expect
      .poll(
        async () => {
          const { data } = await importer.client
            .from("playsets")
            .select("id")
            .eq("name", playsetName)
            .eq("creator", importer.userId)
            .maybeSingle();
          importedId = data?.id;
          return data?.id ?? null;
        },
        { timeout: 30_000 }
      )
      .toBeTruthy();
    const newPlaysetId = importedId as string;

    // The importer's copy shows the same location, map, image,
    // GM details and notes on its own page. Location names are
    // found by heading: they also appear as text inside the map
    // preview's SVG, so an unscoped text locator matches twice.
    await signInAs(page, config, importer, `/playsets/${newPlaysetId}`);
    await expect(
      page.getByRole("heading", { name: "Locations", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: parentName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: childName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(descriptorText)).toBeVisible();
    await expect(page.getByText(noteText)).toBeVisible();
    await expect(page.getByText(gmNoteText)).toBeVisible();
    await expect(
      page.getByAltText(`${parentName} image ${harbourFilename}`)
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: `Map preview for ${parentName}` })
    ).toBeVisible();

    // Links inside the copy name the copies, and the image bytes
    // and note bytes are the originals.
    const { data: locations, error: locationsError } = await importer.client
      .from("playset_locations")
      .select("id,name,parent_location_id,map,map_background_image_filename")
      .eq("playset_id", newPlaysetId);
    failOn("imported locations read", locationsError?.message);
    const newParent = locations!.find((row) => row.name === parentName)!;
    const newChild = locations!.find((row) => row.name === childName)!;
    expect(newChild.parent_location_id).toBe(newParent.id);
    expect(newParent.map_background_image_filename).toBe(mapFilename);
    expect(
      (
        newParent.map as Record<
          string,
          Record<string, { locationIds?: string[] }>
        >
      )["0"]["0"].locationIds
    ).toEqual([newChild.id]);

    const { data: notes } = await importer.client
      .from("playset_notes")
      .select("id,gm_only")
      .eq("playset_id", newPlaysetId)
      .eq("location_id", newParent.id)
      .eq("gm_only", false);
    const { data: contents } = await importer.client
      .from("playset_note_contents")
      .select("content")
      .eq("note_id", notes![0].id)
      .single();
    expect(contents!.content).toBe(noteContent);

    const { data: image, error: imageError } = await importer.client.storage
      .from("playset-images")
      .download(`${newPlaysetId}/${newParent.id}/${harbourFilename}`);
    failOn("imported image read", imageError?.message);
    expect(Buffer.from(await image!.arrayBuffer())).toEqual(tinypng);

    const { data: npc } = await importer.client
      .from("playset_npcs")
      .select("last_location_id")
      .eq("playset_id", newPlaysetId)
      .single();
    expect(npc!.last_location_id).toBe(newChild.id);

    // The original is untouched: still the creator's, its map still
    // naming its own child.
    const { data: original } = await adminClient(config)
      .from("playsets")
      .select("creator")
      .eq("id", playsetId)
      .single();
    expect(original!.creator).toBe(creator.userId);
    const { data: originalParent } = await adminClient(config)
      .from("playset_locations")
      .select("map")
      .eq("id", parentId)
      .single();
    expect(
      (
        originalParent!.map as Record<
          string,
          Record<string, { locationIds?: string[] }>
        >
      )["0"]["0"].locationIds
    ).toEqual([childId]);
  });

  test("a file that is not a playset zip is refused and creates nothing", async ({
    page,
  }) => {
    await signInAs(page, config, importer, "/adventures");

    const { count: before } = await importer.client
      .from("playsets")
      .select("id", { count: "exact", head: true })
      .eq("creator", importer.userId);

    await page.getByLabel("Import adventure file").setInputFiles({
      name: "broken.zip",
      mimeType: "application/zip",
      buffer: Buffer.from("not a zip"),
    });

    await expect(page.getByText(/could not be read/)).toBeVisible();

    const { count: after } = await importer.client
      .from("playsets")
      .select("id", { count: "exact", head: true })
      .eq("creator", importer.userId);
    expect(after).toBe(before);
  });
});
