import { test, expect } from "./test";
import type { Page } from "@playwright/test";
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
import { layoutCheck } from "./layoutCheck";

/**
 * An adventure's creator adds and edits places and lore entries by
 * hand (#744, spec #707, following #743's NPC pattern): Add place
 * in the Locations section's header and Add lore entry in the Lore
 * section's header, and Edit on each row, open the one proposal
 * edit form in hand mode inside the shared form frame. Saving
 * writes the place or lore entry, its GM details where it has
 * them and both notes through the adventure item save call: a new
 * item starts hidden from players with the switch off, an edit
 * changes only the fields the form shows (a place's map, map
 * background and parent place stay as they are) and turning
 * "Players can see this" on shows that chip. At 390x844 both
 * forms open full screen with Save in view and the shared layout
 * check passes.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

const tinypng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

/** Creates a playset through the UI as the signed-in creator and returns its id. */
async function createPlaysetThroughUi(
  page: Page,
  playsetName: string
): Promise<string> {
  await page
    .getByRole("button", { name: "New adventure", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Adventure name").fill(playsetName);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/adventures\/[^/]+$/);
  const playsetId = page.url().split("/").pop() ?? "";
  expect(playsetId.length).toBeGreaterThan(0);
  return playsetId;
}

test.describe("playset places and lore by hand", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-place-lore-hand-creator");
  });

  test.afterAll(async () => {
    if (config) {
      for (const name of createdPlaysetNames) {
        await adminClient(config)
          .from("playsets")
          .delete()
          .eq("name", name);
      }
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
  });

  test("the creator adds a place with GM details and notes and a lore entry, hidden from players, and reloads keep everything; sharing the lore entry shows its chip", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Place Lore Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const locationsPanel = page.locator("#playset-section-locations");
    const lorePanel = page.locator("#playset-section-lore");

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=locations`
    );
    await page.getByRole("button", { name: "Add place" }).click();

    const placeForm = page.getByRole("dialog");
    await expect(placeForm).toBeVisible();
    await placeForm.getByLabel("Name", { exact: true }).fill("Saltmere harbour");
    await placeForm
      .getByLabel("Descriptor", { exact: true })
      .fill("Lantern-lit quay where the tide bells ring");
    await placeForm
      .getByLabel("Trouble", { exact: true })
      .fill("Smugglers use the fog cellars");
    await placeForm
      .getByLabel("Location features", { exact: true })
      .fill("Tide gate, fish market, fog cellars");
    await placeForm
      .getByLabel("Public note", { exact: true })
      .fill("Ask for a boat at the tide gate.");
    await placeForm
      .getByLabel("GM-only note", { exact: true })
      .fill("The harbormaster takes a cut of every run.");
    // Pictures, maps and a parent place are not by hand yet: no
    // map background field shows in the hand form.
    await expect(
      placeForm.getByLabel("Map background image", { exact: true })
    ).toHaveCount(0);
    const placeSwitch = placeForm.getByRole("checkbox", {
      name: "Players can see this",
    });
    await expect(placeSwitch).not.toBeChecked();
    await expect(
      placeForm.getByText("New items start hidden from players.")
    ).toBeVisible();

    await placeForm.getByRole("button", { name: "Save", exact: true }).click();

    const expectHarbourListed = async () => {
      await expect(
        locationsPanel.getByRole("heading", { name: "Saltmere harbour" })
      ).toBeVisible();
      await expect(locationsPanel.getByText("Hidden from players")).toBeVisible();
      await expect(
        locationsPanel.getByText(
          "Descriptor: Lantern-lit quay where the tide bells ring"
        )
      ).toBeVisible();
      await expect(
        locationsPanel.getByText("Trouble: Smugglers use the fog cellars")
      ).toBeVisible();
      await expect(
        locationsPanel.getByText(
          "Location features: Tide gate, fish market, fog cellars"
        )
      ).toBeVisible();
      await expect(
        locationsPanel.getByText("Ask for a boat at the tide gate.")
      ).toBeVisible();
      await expect(
        locationsPanel.getByText(
          "The harbormaster takes a cut of every run."
        )
      ).toBeVisible();
    };
    await expectHarbourListed();

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=lore`
    );
    await page.getByRole("button", { name: "Add lore entry" }).click();

    const loreForm = page.getByRole("dialog");
    await expect(loreForm).toBeVisible();
    await loreForm.getByLabel("Name", { exact: true }).fill("The drowned bell");
    await loreForm
      .getByLabel("Public note", { exact: true })
      .fill("It rings under the harbour at low tide.");
    await loreForm
      .getByLabel("GM-only note", { exact: true })
      .fill("Whoever hears it owes the sea a name.");
    const loreSwitch = loreForm.getByRole("checkbox", {
      name: "Players can see this",
    });
    await expect(loreSwitch).not.toBeChecked();

    await loreForm.getByRole("button", { name: "Save", exact: true }).click();

    const expectBellListed = async () => {
      await expect(
        lorePanel.getByRole("heading", { name: "The drowned bell" })
      ).toBeVisible();
      await expect(lorePanel.getByText("Hidden from players")).toBeVisible();
      await expect(
        lorePanel.getByText("It rings under the harbour at low tide.")
      ).toBeVisible();
      await expect(
        lorePanel.getByText("Whoever hears it owes the sea a name.")
      ).toBeVisible();
    };
    await expectBellListed();

    await page.reload();
    await expectBellListed();
    await expect(
      lorePanel.getByRole("heading", { name: "The drowned bell" })
    ).toHaveCount(1);

    // Editing the lore entry and turning on "Players can see
    // this" shows that chip, and it survives a reload.
    await page
      .getByRole("button", { name: "Edit The drowned bell" })
      .click();
    const editForm = page.getByRole("dialog");
    await expect(editForm).toBeVisible();
    await expect(
      editForm.getByLabel("Name", { exact: true })
    ).toHaveValue("The drowned bell");
    await expect(
      editForm.getByLabel("Public note", { exact: true })
    ).toHaveValue("It rings under the harbour at low tide.");
    await editForm
      .getByRole("checkbox", { name: "Players can see this" })
      .click();
    await editForm.getByRole("button", { name: "Save", exact: true }).click();

    await expect(lorePanel.getByText("Players can see this")).toBeVisible();
    await expect(
      lorePanel.getByText("Whoever hears it owes the sea a name.")
    ).toBeVisible();

    await page.reload();
    await expect(
      lorePanel.getByRole("heading", { name: "The drowned bell" })
    ).toBeVisible();
    await expect(lorePanel.getByText("Players can see this")).toBeVisible();

    // The place added first is still there, hidden, after all that.
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=locations`
    );
    await expectHarbourListed();
  });

  test("editing a place that has a map and a parent place changes its name and leaves the map, map background, parent and picture unchanged", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Place Edit ${stamp}`;
    createdPlaysetNames.push(playsetName);

    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };
    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    const playsetId = playset.data!.id;

    const parent = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: "Saltmere",
        shared_with_players: true,
      })
      .select("id")
      .single();
    failOn("parent place", parent.error?.message);
    const parentId = parent.data!.id;

    const seededMap = {
      "0": { "0": { type: "location", locationIds: [parentId] } },
    };
    const place = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: "Saltmere harbou",
        parent_location_id: parentId,
        shared_with_players: false,
        image_filenames: ["harbour.png"],
        map: seededMap,
        map_rows: 1,
        map_cols: 1,
        map_hex_size: 20,
        map_background_image_filename: "harbour-map.png",
        show_map: true,
      })
      .select("id")
      .single();
    failOn("place", place.error?.message);
    const placeId = place.data!.id;

    // The picture and map background the hand edit must leave
    // alone, stored for real so the row resolves and shows them
    // (a seeded filename with no stored object logs a
    // useResolvedPlaysetImageUrl error and fails the test).
    for (const filename of ["harbour.png", "harbour-map.png"]) {
      const upload = await creator.client.storage
        .from("playset-images")
        .upload(
          `${playsetId}/${placeId}/${filename}`,
          new Blob([tinypng], { type: "image/png" }),
          { contentType: "image/png", upsert: true }
        );
      failOn("place picture", upload.error?.message);
    }

    // The GM details and both notes the edit must carry through:
    // a prefill mapping bug would clear them while saving the name.
    const gmDetails = await creator.client
      .from("playset_location_gm_details")
      .insert({
        location_id: placeId,
        fields: { Harbour: "Tide gate" },
        descriptor: "Lantern-lit quay",
        trouble: "Smugglers use the fog cellars",
        location_features: "Tide gate, fish market",
      });
    failOn("GM details", gmDetails.error?.message);
    for (const [gmOnly, text] of [
      [false, "Ask for a boat at the tide gate."],
      [true, "Mind the fog cellars."],
    ] as const) {
      const noteId = crypto.randomUUID();
      const note = await creator.client.from("playset_notes").insert({
        id: noteId,
        playset_id: playsetId,
        location_id: placeId,
        gm_only: gmOnly,
      });
      failOn("note", note.error?.message);
      const content = await creator.client
        .from("playset_note_contents")
        .insert({ note_id: noteId, content: noteContentBase64(text) });
      failOn("note content", content.error?.message);
    }

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=locations`
    );
    await page
      .getByRole("button", { name: "Edit Saltmere harbou" })
      .click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
      "Saltmere harbou"
    );
    await expect(form.getByLabel("Descriptor", { exact: true })).toHaveValue(
      "Lantern-lit quay"
    );
    await expect(form.getByLabel("Public note", { exact: true })).toHaveValue(
      "Ask for a boat at the tide gate."
    );
    await form
      .getByLabel("Name", { exact: true })
      .fill("Saltmere harbour");
    await form.getByRole("button", { name: "Save", exact: true }).click();

    const locationsPanel = page.locator("#playset-section-locations");
    // Exact names: without them "Saltmere harbou" matches inside
    // "Saltmere harbour" and the old name never reaches count 0.
    await expect(
      locationsPanel.getByRole("heading", {
        name: "Saltmere harbour",
        exact: true,
      })
    ).toBeVisible();
    await expect(
      locationsPanel.getByRole("heading", {
        name: "Saltmere harbou",
        exact: true,
      })
    ).toHaveCount(0);

    await page.reload();
    await expect(
      locationsPanel.getByRole("heading", {
        name: "Saltmere harbour",
        exact: true,
      })
    ).toBeVisible();
    // Everything the edit form showed survived the edit: the GM
    // details (the fields record included) and both notes.
    await expect(
      locationsPanel.getByText("Descriptor: Lantern-lit quay")
    ).toBeVisible();
    await expect(
      locationsPanel.getByText("Trouble: Smugglers use the fog cellars")
    ).toBeVisible();
    await expect(
      locationsPanel.getByText("Harbour: Tide gate")
    ).toBeVisible();
    await expect(
      locationsPanel.getByText("Ask for a boat at the tide gate.")
    ).toBeVisible();
    await expect(
      locationsPanel.getByText("Mind the fog cellars.")
    ).toBeVisible();
    await expect(
      locationsPanel.getByRole("img", {
        name: "Saltmere harbour image harbour.png",
      })
    ).toBeVisible();

    // The map, map background, parent place and picture the edit
    // never showed are untouched in what is stored.
    const { data, error } = await adminClient(config)
      .from("playset_locations")
      .select(
        "name,parent_location_id,map,map_background_image_filename,image_filenames"
      )
      .eq("id", placeId)
      .maybeSingle();
    expect(error).toBeNull();
    expect(data).toEqual({
      name: "Saltmere harbour",
      parent_location_id: parentId,
      map: seededMap,
      map_background_image_filename: "harbour-map.png",
      image_filenames: ["harbour.png"],
    });
  });

  test("at 390x844 both forms open full screen with Save in view and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Hand Place Lore Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    const expectFullScreenWithSave = async (form: ReturnType<Page["getByRole"]>) => {
      await expect(form).toBeVisible();
      // Full screen: the dialog covers the whole phone viewport.
      const box = await form.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      });
      expect(box.width).toBe(390);
      expect(box.height).toBe(844);
      await layoutCheck(
        page,
        form.getByRole("button", { name: "Save", exact: true })
      );
    };

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Locations/ })
      .click();

    // Add place spans the panel width under the section title.
    const addPlace = page.getByRole("button", { name: "Add place" });
    await expect(addPlace).toBeVisible();
    await expect
      .poll(async () => {
        const width = await addPlace.evaluate((el) =>
          el.getBoundingClientRect().width
        );
        return width > 300;
      })
      .toBe(true);

    await addPlace.click();
    const placeForm = page.getByRole("dialog");
    await expectFullScreenWithSave(placeForm);
    await placeForm.getByRole("button", { name: "Cancel" }).click();
    await expect(placeForm).toBeHidden();

    await page.getByRole("button", { name: "Back to sections" }).click();
    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Lore/ })
      .click();

    const addLore = page.getByRole("button", { name: "Add lore entry" });
    await expect(addLore).toBeVisible();
    await expect
      .poll(async () => {
        const width = await addLore.evaluate((el) =>
          el.getBoundingClientRect().width
        );
        return width > 300;
      })
      .toBe(true);

    await addLore.click();
    const loreForm = page.getByRole("dialog");
    await expectFullScreenWithSave(loreForm);
  });
});
