import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * A playset's images (#485, spec #250): a location with a hex map and a
 * background image uploaded through the API shows its map preview drawn
 * on that background in the creator's Locations section, alongside the
 * location's stored images; deleting the location removes its images.
 * Deleting the playset from its header leaves no object under its
 * folder. Object checks use the service-role client.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const tinypng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

function failOn(what: string, message: string | undefined) {
  if (message) {
    throw new Error(`e2e: could not insert ${what}: ${message}`);
  }
}

async function uploadImage(
  person: E2EPerson,
  playsetId: string,
  itemId: string,
  filename: string
) {
  const { error } = await person.client.storage
    .from("playset-images")
    .upload(
      `${playsetId}/${itemId}/${filename}`,
      new Blob([tinypng], { type: "image/png" }),
      { contentType: "image/png", upsert: true }
    );
  failOn("playset image", error?.message);
}

async function listAll(
  config: StackConfig,
  prefix: string
): Promise<Array<{ name: string; id: string | null }>> {
  const admin = adminClient(config);
  const entries: Array<{ name: string; id: string | null }> = [];
  let offset = 0;
  for (;;) {
    const { data } = await admin.storage
      .from("playset-images")
      .list(prefix, { limit: 100, offset });
    const page = data ?? [];
    entries.push(...page);
    if (page.length < 100) {
      return entries;
    }
    offset += page.length;
  }
}

async function folderPaths(
  config: StackConfig,
  prefix: string
): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await listAll(config, prefix)) {
    if (entry.id) {
      paths.push(`${prefix}/${entry.name}`);
      continue;
    }
    for (const file of await listAll(config, `${prefix}/${entry.name}`)) {
      paths.push(`${prefix}/${entry.name}/${file.name}`);
    }
  }
  return paths;
}

async function removeFolder(config: StackConfig, playsetId: string) {
  const paths = await folderPaths(config, playsetId);
  if (paths.length > 0) {
    await adminClient(config).storage.from("playset-images").remove(paths);
  }
}

test.describe("playset images", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let mapPlaysetId: string;
  let mapLocationId: string;
  let mapLocationName: string;
  let mapChildLocationId: string;
  let childLocationName: string;
  let deletePlaysetId: string;
  let deletePlaysetName: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-images-creator");

    // One playset holding a located hex map on a background image, plus
    // a stored location image, inserted through the API as its creator.
    const mapPlayset = await creator.client
      .from("playsets")
      .insert({
        name: `E2E Playset Images Map ${stamp}`,
        creator: creator.userId,
      })
      .select("id")
      .single();
    failOn("playset", mapPlayset.error?.message);
    mapPlaysetId = mapPlayset.data!.id;

    // A child location placed in a hex of the mapped location's map.
    childLocationName = `E2E Lantern Quay ${stamp}`;
    const childLocation = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: mapPlaysetId,
        name: childLocationName,
        shared_with_players: false,
        image_filenames: ["quay.png"],
      })
      .select("id")
      .single();
    failOn("child location", childLocation.error?.message);
    mapChildLocationId = childLocation.data!.id;

    mapLocationName = `E2E Mapped Harbour ${stamp}`;
    const location = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: mapPlaysetId,
        name: mapLocationName,
        shared_with_players: false,
        image_filenames: ["harbour.png"],
        map: {
          "0": {
            "0": { type: "path" },
            "1": {
              type: "location",
              locationIds: [mapChildLocationId],
            },
          },
          "1": {
            "0": { type: "path" },
          },
        },
        map_rows: 3,
        map_cols: 4,
        map_hex_size: 20,
        map_background_image_filename: "map.png",
        map_background_image_fit: "contain",
        show_map: true,
      })
      .select("id")
      .single();
    failOn("location", location.error?.message);
    mapLocationId = location.data!.id;

    // The child sits in the mapped location's hex: its parent is that
    // location (set now that the parent row exists).
    const childParent = await creator.client
      .from("playset_locations")
      .update({ parent_location_id: mapLocationId })
      .eq("id", mapChildLocationId);
    failOn("child parent", childParent.error?.message);

    await uploadImage(creator, mapPlaysetId, mapLocationId, "map.png");
    await uploadImage(creator, mapPlaysetId, mapLocationId, "harbour.png");
    await uploadImage(
      creator,
      mapPlaysetId,
      mapChildLocationId,
      "quay.png"
    );

    // A second playset with one stored image, for the header delete.
    deletePlaysetName = `E2E Playset Images Delete ${stamp}`;
    const deletePlayset = await creator.client
      .from("playsets")
      .insert({ name: deletePlaysetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("playset", deletePlayset.error?.message);
    deletePlaysetId = deletePlayset.data!.id;

    const deleteLocation = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: deletePlaysetId,
        name: `E2E Doomed Harbour ${stamp}`,
        shared_with_players: false,
        image_filenames: ["doomed.png"],
      })
      .select("id")
      .single();
    failOn("location", deleteLocation.error?.message);

    await uploadImage(
      creator,
      deletePlaysetId,
      deleteLocation.data!.id,
      "doomed.png"
    );
  });

  test.afterAll(async () => {
    if (config && mapPlaysetId) {
      await removeFolder(config, mapPlaysetId).catch(() => {});
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", mapPlaysetId);
    }
    if (config && deletePlaysetId) {
      await removeFolder(config, deletePlaysetId).catch(() => {});
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", deletePlaysetId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
  });

  test("a location's hex map previews on its background image in the creator's Locations section, and deleting the location removes its images", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${mapPlaysetId}`);

    await expect(page.getByText(mapLocationName)).toBeVisible();

    // The stored location image shows.
    await expect(
      page.locator(
        `img[alt^="${mapLocationName} image"][src^="blob:"]`
      )
    ).toBeVisible();

    // The hex map is drawn on the background image.
    const preview = page.getByRole("img", {
      name: `Map preview for ${mapLocationName}`,
    });
    await expect(preview).toBeVisible();
    await expect(
      preview.locator("image[href^='blob:']:not([clip-path])")
    ).toBeVisible();
    expect(await preview.locator("polygon").count()).toBeGreaterThan(0);
    // The seeded path cells join up with the map's path lines.
    expect(await preview.locator("line.path-line").count()).toBeGreaterThan(0);

    // The hex holding the child location labels it by name and fills
    // with the child's stored image, as on the world location map.
    await expect(preview.getByText(childLocationName)).toBeVisible();
    await expect(
      preview.locator("image[clip-path][href^='blob:']")
    ).toBeVisible();

    // Deleting the location removes its images from the bucket.
    await page
      .getByRole("button", { name: `Delete location ${mapLocationName}` })
      .click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page.getByText(mapLocationName)).toHaveCount(0);
    expect(
      await folderPaths(config, `${mapPlaysetId}/${mapLocationId}`)
    ).toEqual([]);
  });

  test("the creator deletes the playset from its header and no object remains under its folder", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${deletePlaysetId}`);

    await expect(
      page.getByRole("heading", { name: deletePlaysetName, exact: true })
    ).toBeVisible();
    expect(await folderPaths(config, deletePlaysetId)).toHaveLength(1);

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page).toHaveURL(/\/(playsets|adventures)$/);
    expect(await folderPaths(config, deletePlaysetId)).toEqual([]);

    const { data } = await adminClient(config)
      .from("playsets")
      .select("id")
      .eq("id", deletePlaysetId)
      .maybeSingle();
    expect(data).toBeNull();
  });
});
