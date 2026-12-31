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
 * One playset's lore (#365, spec #250): a lore entry with a note
 * inserted through the API as its creator shows in the creator's Lore
 * section -- its name, its tags and the note converted from base64
 * Yjs to Markdown. Another signed-in user's view has no Lore section
 * at all, and the creator's delete takes the entry out of the section.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Playset Lore ${stamp}`;
const loreName = `E2E Sunken Vault ${stamp}`;
const tagText = `E2E harbour ${stamp}`;
const noteText = `E2E public vault note ${stamp}`;
const gmNoteText = `E2E GM-only vault note ${stamp}`;

test.describe("playset lore", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId: string;
  let loreId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-lore-creator");
    otherPerson = await createPerson(config, "e2e-playset-lore-other");

    // The playset, its lore, and its public note all arrive through
    // the API as the creator, as the builder or import would insert
    // them (later tickets).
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
    playsetId = playset.data!.id;
    await shareAdventure(config, playsetId);

    const lore = await creator.client
      .from("playset_lore")
      .insert({
        playset_id: playsetId,
        name: loreName,
        shared_with_players: false,
        tags: [tagText],
      })
      .select("id")
      .single();
    failOn("lore", lore.error?.message);
    loreId = lore.data!.id;

    const noteId = crypto.randomUUID();
    const note = await creator.client.from("playset_notes").insert({
      id: noteId,
      playset_id: playsetId,
      lore_id: loreId,
      gm_only: false,
    });
    failOn("note", note.error?.message);

    const content = await creator.client.from("playset_note_contents").insert({
      note_id: noteId,
      content: noteContentBase64(noteText, "emphasis"),
    });
    failOn("note content", content.error?.message);

    const gmNoteId = crypto.randomUUID();
    const gmNote = await creator.client.from("playset_notes").insert({
      id: gmNoteId,
      playset_id: playsetId,
      lore_id: loreId,
      gm_only: true,
    });
    failOn("GM-only note", gmNote.error?.message);

    const gmContent = await creator.client
      .from("playset_note_contents")
      .insert({
        note_id: gmNoteId,
        content: noteContentBase64(gmNoteText),
      });
    failOn("GM-only note content", gmContent.error?.message);
  });

  test.afterAll(async () => {
    if (config && playsetId) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", playsetId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("the creator sees the lore, its tags and its public note as Markdown in the Lore section", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: "Lore", exact: true })
    ).toBeVisible();
    await expect(page.getByText(loreName)).toBeVisible();
    await expect(page.getByText("Hidden from players")).toBeVisible();
    await expect(page.getByText(tagText)).toBeVisible();
    await expect(page.getByText(noteText)).toBeVisible();
    await expect(page.locator("em", { hasText: "emphasis" })).toBeVisible();
    await expect(page.getByText(gmNoteText)).toBeVisible();
  });

  test("another signed-in user's view has no Lore section", async ({ page }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Lore", exact: true })
    ).toHaveCount(0);
    await expect(page.getByText(loreName)).toHaveCount(0);
    await expect(page.getByText(tagText)).toHaveCount(0);
  });

  test("the creator deletes the lore entry and it leaves the section", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(page.getByText(loreName)).toBeVisible();
    await page
      .getByRole("button", { name: `Delete lore entry ${loreName}` })
      .click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page.getByText(loreName)).toHaveCount(0);
    await expect(page.getByText("No lore yet.")).toBeVisible();

    const { data } = await adminClient(config)
      .from("playset_lore")
      .select("id")
      .eq("id", loreId)
      .maybeSingle();
    expect(data).toBeNull();
  });
});
