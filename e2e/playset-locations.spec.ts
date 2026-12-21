import { test, expect } from "@playwright/test";
import { TiptapTransformer } from "@hocuspocus/transformer";
import * as Y from "yjs";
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
 * One playset's locations (#363, spec #250): a location with GM
 * details and a public note inserted through the API as its creator
 * shows in the creator's Locations section -- its name, shared flag,
 * GM details and the note converted from base64 Yjs to Markdown.
 * Another signed-in user's view has no Locations section at all, and
 * the creator's delete takes the location out of the section.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Playset Locations ${stamp}`;
const locationName = `E2E Harbour Town ${stamp}`;
const descriptorText = `E2E descriptor ${stamp}`;
const troubleText = `E2E trouble ${stamp}`;
const featuresText = `E2E features ${stamp}`;
const noteText = `E2E public harbour note ${stamp}`;
const gmNoteText = `E2E GM-only harbour note ${stamp}`;

/** Base64 Yjs bytes for one paragraph (one italic word when named), as a note content row stores them. */
function noteContentBase64(text: string, italicWord?: string): string {
  const content: Array<Record<string, unknown>> = italicWord
    ? [
        { type: "text", text: `${text} with ` },
        {
          type: "text",
          text: italicWord,
          marks: [{ type: "italic" }],
        },
        { type: "text", text: " aboard." },
      ]
    : [{ type: "text", text }];
  const pmJson: Record<string, unknown> = {
    type: "doc",
    content: [{ type: "paragraph", content }],
  };
  const doc = TiptapTransformer.toYdoc(pmJson, "default");
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}

test.describe("playset locations", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId: string;
  let locationId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-locations-creator");
    otherPerson = await createPerson(config, "e2e-playset-locations-other");

    // The playset, its location, GM details and public note all arrive
    // through the API as the creator, as the builder or import would
    // insert them (later tickets).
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

    const location = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: locationName,
        shared_with_players: false,
      })
      .select("id")
      .single();
    failOn("location", location.error?.message);
    locationId = location.data!.id;

    const gmDetails = await creator.client
      .from("playset_location_gm_details")
      .insert({
        location_id: locationId,
        descriptor: descriptorText,
        trouble: troubleText,
        location_features: featuresText,
      });
    failOn("GM details", gmDetails.error?.message);

    const noteId = crypto.randomUUID();
    const note = await creator.client.from("playset_notes").insert({
      id: noteId,
      playset_id: playsetId,
      location_id: locationId,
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
      location_id: locationId,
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

  test("the creator sees the location, its GM details and its public note as Markdown in the Locations section", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: "Locations", exact: true })
    ).toBeVisible();
    await expect(page.getByText(locationName)).toBeVisible();
    await expect(page.getByText("Not shared with players")).toBeVisible();
    await expect(page.getByText(descriptorText)).toBeVisible();
    await expect(page.getByText(troubleText)).toBeVisible();
    await expect(page.getByText(featuresText)).toBeVisible();
    await expect(page.getByText(noteText)).toBeVisible();
    await expect(page.locator("em", { hasText: "emphasis" })).toBeVisible();
    await expect(page.getByText(gmNoteText)).toBeVisible();
  });

  test("another signed-in user's view has no Locations section", async ({
    page,
  }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Locations", exact: true })
    ).toHaveCount(0);
    await expect(page.getByText(locationName)).toHaveCount(0);
    await expect(page.getByText(descriptorText)).toHaveCount(0);
  });

  test("the creator deletes the location and it leaves the section", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(page.getByText(locationName)).toBeVisible();
    await page
      .getByRole("button", { name: `Delete location ${locationName}` })
      .click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page.getByText(locationName)).toHaveCount(0);
    await expect(page.getByText("No locations yet.")).toBeVisible();

    const { data } = await adminClient(config)
      .from("playset_locations")
      .select("id")
      .eq("id", locationId)
      .maybeSingle();
    expect(data).toBeNull();
  });
});
