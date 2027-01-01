import { test, expect } from "./test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  createPerson,
  deletePerson,
  noteContentBase64,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { shareAdventure } from "./adventureSharing";
import { PACKAGE_FIXTURE, deleteAdventureWithFiles } from "./packageImport";

/**
 * Importing an old playset zip (#386's format) through the package
 * pipeline (#871, user story 16, spec #708): the creator exports a
 * playset that holds a location with a child inside it and a hex map
 * cell naming that child, an NPC whose last place is the child, GM
 * details and notes, and two plot steps; another signed-in user
 * imports that zip on the Adventures page.
 *
 * The old export upgrades on import, so the copy shows the same
 * places with the same names and a "Story" chapter whose scenes are
 * the plot steps in order — and the hex map cells name the copy's own
 * places, never the original's. The original is untouched. A file
 * that is not a zip is refused in the import dialog and creates
 * nothing for the importer.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Import Playset ${stamp}`;
const parentName = `E2E Import Harbour ${stamp}`;
const childName = `E2E Import Lighthouse ${stamp}`;
const npcName = `E2E Import Keeper ${stamp}`;
const firstStepTitle = `E2E Import Step one ${stamp}`;
const secondStepTitle = `E2E Import Step two ${stamp}`;
// Three different pictures, because a picture is stored once per its
// digest: three copies of one image would share one stored file, and
// the import would have only one picture to carry.
const harbourFilename = "harbour.jpg";
const mapFilename = "map.jpg";
const portraitFilename = "portrait.png";
const harbourBytes = readFileSync(
  join(PACKAGE_FIXTURE, "pictures/saltmere-harbour.jpg")
);
const mapBytes = readFileSync(
  join(PACKAGE_FIXTURE, "pictures/letter-from-the-abbot.jpg")
);
const portraitBytes = readFileSync(
  join(PACKAGE_FIXTURE, "pictures/brother-anselm.png")
);
const descriptorText = `E2E import descriptor ${stamp}`;
const noteText = `E2E import harbour note ${stamp}`;
const gmNoteText = `E2E import GM-only note ${stamp}`;

function failOn(what: string, message: string | undefined) {
  if (message) {
    throw new Error(`e2e: could not insert ${what}: ${message}`);
  }
}

/** The address of a new adventure's page: `/adventures/<id>`. */
const ADVENTURE_URL = /\/adventures\/[0-9a-f-]{36}/;

/** The id of the adventure a finished import opened. */
function adventureIdOf(url: string): string {
  const id = /\/adventures\/([0-9a-f-]{36})/.exec(url)?.[1];
  if (!id) {
    throw new Error(`e2e: the import did not open an adventure page: ${url}`);
  }
  return id;
}

test.describe("playset import", () => {
  // The upgraded places and people carry their pictures as library
  // pictures, so the adventure page's legacy item-picture reader asks
  // the item folder for a file that now lives in the library instead:
  // it logs a 400 and leaves the picture absent. Showing a library
  // picture on an item is #846's; this spec imports what an import
  // writes today, so the two lines are allowed here.
  test.use({
    allowedConsoleErrors: {
      errors: [
        {
          pattern: /^Failed to load resource: the server responded with a status of 400 \(/,
          reason:
            "the adventure page's legacy item-picture reader asks for a file the import stored in the picture library; showing library pictures on items is #846",
        },
        {
          pattern: /^useResolvedPlaysetImageUrl /,
          reason:
            "same read: the app logs the missing legacy item picture while the imported library picture record is what the import wrote (#846)",
        },
      ],
    },
  });
  let config: StackConfig;
  let creator: E2EPerson;
  let importer: E2EPerson;
  let playsetId: string;
  let parentId: string;
  let childId: string;
  let importedId: string | undefined;
  let noteContent: string;

  async function uploadAsCreator(
    itemId: string,
    filename: string,
    bytes: Buffer,
    contentType: string
  ) {
    const { error } = await creator.client.storage
      .from("playset-images")
      .upload(`${playsetId}/${itemId}/${filename}`, new Blob([bytes]), {
        contentType,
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

    // Two plot steps in order: the old export's story, which the
    // upgrade turns into the "Story" chapter's scenes.
    for (const [index, title] of [firstStepTitle, secondStepTitle].entries()) {
      failOn(
        "plot step",
        (
          await creator.client.from("playset_plot_steps").insert({
            playset_id: playsetId,
            title,
            summary: `E2E import step summary ${index} ${stamp}`,
            details: `E2E import step details ${index} ${stamp}`,
            sort_order: index,
            done: false,
          })
        ).error?.message
      );
    }

    await uploadAsCreator(parentId, harbourFilename, harbourBytes, "image/jpeg");
    await uploadAsCreator(parentId, mapFilename, mapBytes, "image/jpeg");
    await uploadAsCreator(npcId, portraitFilename, portraitBytes, "image/png");
  });

  test.afterAll(async () => {
    for (const id of [playsetId, importedId]) {
      if (!id) {
        continue;
      }
      await deleteAdventureWithFiles(config, id).catch(() => {});
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (importer) {
      await deletePerson(config, importer.userId).catch(() => {});
    }
  });

  test("importing an exported playset shows its plot steps as the Story chapter's scenes and its hex map cells naming the copy's places", async ({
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
    await page.getByLabel("Import adventure file").setInputFiles(zipPath);

    // The old export is read as a package: the summary names the
    // adventure, and Import runs the one apply.
    const dialog = page.getByRole("dialog", { name: "Import adventure" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(`This package holds ${playsetName}.`)
    ).toBeVisible();
    await expect(
      dialog.getByRole("list", { name: "Package contents" })
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Import" }).click();

    // The import lands on the importer's own new adventure.
    await page.waitForURL(ADVENTURE_URL, { timeout: 60_000 });
    importedId = adventureIdOf(page.url());
    const newPlaysetId = importedId;
    const { data: imported } = await importer.client
      .from("playsets")
      .select("creator,name")
      .eq("id", newPlaysetId)
      .single();
    expect(imported?.creator).toBe(importer.userId);
    expect(imported?.name).toBe(playsetName);

    // The plot steps are the "Story" chapter's scenes, in order.
    const story = page.getByRole("region", { name: "Chapter 1: Story" });
    await expect(story).toBeVisible();
    await expect(
      story.getByRole("heading", { name: firstStepTitle, exact: true })
    ).toBeVisible();
    await expect(
      story.getByRole("heading", { name: secondStepTitle, exact: true })
    ).toBeVisible();
    const sceneTitles = await story
      .getByRole("heading", { level: 4 })
      .allTextContents();
    expect(sceneTitles.map((title) => title.trim())).toEqual([
      firstStepTitle,
      secondStepTitle,
    ]);

    // The locations are the copy's places.
    await expect(
      page.getByRole("heading", { name: parentName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: childName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: npcName, exact: true })
    ).toBeVisible();

    // The hex map cells, the child's parent and the NPC's last place
    // name the copies, never the original's ids.
    const { data: locations, error: locationsError } = await importer.client
      .from("playset_locations")
      .select("id,name,parent_location_id,map")
      .eq("playset_id", newPlaysetId);
    failOn("imported locations read", locationsError?.message);
    const newParent = locations!.find((row) => row.name === parentName)!;
    const newChild = locations!.find((row) => row.name === childName)!;
    expect(newChild.parent_location_id).toBe(newParent.id);
    expect(
      (
        newParent.map as Record<
          string,
          Record<string, { locationIds?: string[] }>
        >
      )["0"]["0"].locationIds
    ).toEqual([newChild.id]);

    const { data: npc } = await importer.client
      .from("playset_npcs")
      .select("last_location_id")
      .eq("playset_id", newPlaysetId)
      .single();
    expect(npc!.last_location_id).toBe(newChild.id);

    // The original is untouched: still the creator's, its map still
    // naming its own child.
    const { data: original } = await creator.client
      .from("playsets")
      .select("creator")
      .eq("id", playsetId)
      .single();
    expect(original!.creator).toBe(creator.userId);
    const { data: originalParent } = await creator.client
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

  test("a file that is not a zip is refused in the dialog and creates nothing", async ({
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

    const dialog = page.getByRole("dialog", { name: "Import adventure" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(/This adventure zip could not be read/)
    ).toBeVisible();
    await expect(
      dialog.getByText("This package can't be imported yet. Nothing has been created.")
    ).toBeVisible();

    const { count: after } = await importer.client
      .from("playsets")
      .select("id", { count: "exact", head: true })
      .eq("creator", importer.userId);
    expect(after).toBe(before);
    await dialog.getByRole("button", { name: "Close" }).click();
  });
});
