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
 * An adventure's creator adds and edits NPCs by hand (#743, spec
 * #707): Add person in the NPCs section's header and Edit on each
 * NPC row open the one NPC form (the builder proposal edit form in
 * hand mode) inside the shared form frame. Saving writes the NPC,
 * its rank, voice, GM details and both notes through the adventure
 * item save call: a new NPC starts hidden from players with the
 * switch off, an edit changes only the fields the form shows (the
 * NPC's pictures stay as they are) and turning "Players can see
 * this" on shows that chip. At 390x844 the form opens full screen
 * with Save in view and the shared layout check passes.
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

test.describe("playset NPCs by hand", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-npc-hand-creator");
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

  test("the creator adds an NPC with rank, voice, GM details and both notes, hidden from players, and a reload keeps everything", async ({
    page,
  }) => {
    const playsetName = `E2E Hand NPC Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await signInAs(page, config, creator, `/adventures/${playsetId}?section=npcs`);
    await page.getByRole("button", { name: "Add person" }).click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form.getByLabel("Name", { exact: true }).fill("Harbour master Ilse");
    await form.getByLabel("Rank", { exact: true }).selectOption("formidable");
    await form
      .getByLabel("Voice", { exact: true })
      .fill("Clipped, never wastes a word");
    // The NPC's description is its GM descriptor field.
    await form
      .getByLabel("Descriptor", { exact: true })
      .fill("Salt-stained coat and a lantern");
    await form
      .getByLabel("Goal", { exact: true })
      .fill("Keep the harbour lights lit");
    await form
      .getByLabel("Public note", { exact: true })
      .fill("Ask for Ilse at the tide gate.");
    await form
      .getByLabel("GM-only note", { exact: true })
      .fill("She owes the harbormaster.");
    const playersSwitch = form.getByRole("checkbox", {
      name: "Players can see this",
    });
    await expect(playersSwitch).not.toBeChecked();
    await expect(
      form.getByText("New items start hidden from players.")
    ).toBeVisible();

    await form.getByRole("button", { name: "Save", exact: true }).click();

    const expectIlseListed = async () => {
      await expect(
        page.getByRole("heading", { name: "Harbour master Ilse" })
      ).toBeVisible();
      await expect(page.getByText("Hidden from players")).toBeVisible();
      await expect(page.getByText("Formidable", { exact: true })).toBeVisible();
      await expect(
        page.getByText("Clipped, never wastes a word")
      ).toBeVisible();
      await expect(
        page.getByText("Descriptor: Salt-stained coat and a lantern")
      ).toBeVisible();
      await expect(
        page.getByText("Goal: Keep the harbour lights lit")
      ).toBeVisible();
      await expect(
        page.getByText("Ask for Ilse at the tide gate.")
      ).toBeVisible();
      await expect(
        page.getByText("She owes the harbormaster.")
      ).toBeVisible();
    };
    await expectIlseListed();

    // Saving again after a lost reply must not add a second Ilse:
    // the form above saved once, and the reload still lists one.
    await page.reload();
    await expectIlseListed();
    await expect(
      page.getByRole("heading", { name: "Harbour master Ilse" })
    ).toHaveCount(1);
  });

  test("editing an NPC's name survives a reload with its picture unchanged, and turning on Players can see this shows that chip", async ({
    page,
  }) => {
    const playsetName = `E2E Hand NPC Edit ${stamp}`;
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
    const npc = await creator.client
      .from("playset_npcs")
      .insert({
        playset_id: playsetId,
        name: "Harbour master Ilze",
        voice: "Clipped, never wastes a word",
        rank: "dangerous",
        shared_with_players: false,
        image_filenames: ["ilse-portrait.png"],
      })
      .select("id")
      .single();
    failOn("NPC", npc.error?.message);
    const npcId = npc.data!.id;

    // The picture the hand edit must leave alone, stored for real
    // so the row resolves and shows it.
    const upload = await creator.client.storage
      .from("playset-images")
      .upload(
        `${playsetId}/${npcId}/ilse-portrait.png`,
        new Blob([tinypng], { type: "image/png" }),
        { contentType: "image/png", upsert: true }
      );
    failOn("NPC picture", upload.error?.message);

    // The GM details and both notes the edit must carry through:
    // a prefill mapping bug would clear them while saving the name.
    const gmDetails = await creator.client
      .from("playset_npc_gm_details")
      .insert({
        npc_id: npcId,
        goal: "Keep the harbour lights lit",
        descriptor: "Salt-stained coat",
        first_look: "A lantern over one shoulder",
      });
    failOn("GM details", gmDetails.error?.message);
    for (const [gmOnly, text] of [
      [false, "Ask for Ilse at the tide gate."],
      [true, "She owes the harbormaster."],
    ] as const) {
      const noteId = crypto.randomUUID();
      const note = await creator.client.from("playset_notes").insert({
        id: noteId,
        playset_id: playsetId,
        npc_id: npcId,
        gm_only: gmOnly,
      });
      failOn("note", note.error?.message);
      const content = await creator.client
        .from("playset_note_contents")
        .insert({ note_id: noteId, content: noteContentBase64(text) });
      failOn("note content", content.error?.message);
    }

    await signInAs(page, config, creator, `/adventures/${playsetId}?section=npcs`);
    await page
      .getByRole("button", { name: "Edit Harbour master Ilze" })
      .click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form
      .getByLabel("Name", { exact: true })
      .fill("Harbour master Ilse");
    await form
      .getByRole("checkbox", { name: "Players can see this" })
      .click();
    await form.getByRole("button", { name: "Save", exact: true }).click();

    await expect(
      page.getByRole("heading", { name: "Harbour master Ilse" })
    ).toBeVisible();
    await expect(page.getByText("Players can see this")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Harbour master Ilze" })
    ).toHaveCount(0);

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Harbour master Ilse" })
    ).toBeVisible();
    await expect(page.getByText("Players can see this")).toBeVisible();
    await expect(
      page.getByRole("img", {
        name: "Harbour master Ilse image ilse-portrait.png",
      })
    ).toBeVisible();
    // Everything the edit form showed survived the edit untouched
    // fields and all: rank, voice, GM details and both notes.
    await expect(page.getByText("Dangerous", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Clipped, never wastes a word")
    ).toBeVisible();
    await expect(
      page.getByText("Goal: Keep the harbour lights lit")
    ).toBeVisible();
    await expect(
      page.getByText("Descriptor: Salt-stained coat")
    ).toBeVisible();
    await expect(
      page.getByText("First look: A lantern over one shoulder")
    ).toBeVisible();
    await expect(
      page.getByText("Ask for Ilse at the tide gate.")
    ).toBeVisible();
    await expect(
      page.getByText("She owes the harbormaster.")
    ).toBeVisible();

    // The picture filename the edit never showed is untouched, and
    // the sharing flag the switch set is what's stored.
    const { data, error } = await adminClient(config)
      .from("playset_npcs")
      .select("name,image_filenames,shared_with_players")
      .eq("id", npcId)
      .maybeSingle();
    expect(error).toBeNull();
    expect(data).toEqual({
      name: "Harbour master Ilse",
      image_filenames: ["ilse-portrait.png"],
      shared_with_players: true,
    });
  });

  test("at 390x844 the form opens full screen with Save in view and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Hand NPC Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^NPCs/ })
      .click();

    // Add person spans the panel width under the section title.
    const addPerson = page.getByRole("button", { name: "Add person" });
    await expect(addPerson).toBeVisible();
    await expect
      .poll(async () => {
        const width = await addPerson.evaluate((el) =>
          el.getBoundingClientRect().width
        );
        return width > 300;
      })
      .toBe(true);

    await addPerson.click();
    const form = page.getByRole("dialog");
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
  });
});
