import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";

/**
 * A new adventure leads its creator to the Add actions (#748, spec
 * #707): a fresh adventure (no introduction, no NPCs, places, lore
 * entries, random tables or plot steps) opens with the empty-state
 * panel under the header — Add person filled, the other panel
 * buttons outlined — while the item sections' own Add buttons hide
 * and Start campaign is disabled with its line. Adding an NPC from
 * the panel removes the panel and Start campaign is the filled
 * main action again. At 390x844 Add person is in view on load and
 * the shared layout check passes.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

const PANEL_TEXT =
  "This adventure is empty. Add a person, a place, a lore entry or a table, or write the introduction.";
const START_LINE =
  "Add something to this adventure before starting a campaign";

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

test.describe("playset empty adventure", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-empty-creator");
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

  test("a new adventure shows the panel with Add person as the only filled button, no section Add buttons, and Start campaign disabled with its line", async ({
    page,
  }) => {
    const playsetName = `E2E Empty Panel Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    await createPlaysetThroughUi(page, playsetName);

    await expect(page.getByText(PANEL_TEXT, { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start campaign", exact: true })
    ).toBeDisabled();
    await expect(page.getByText(START_LINE, { exact: true })).toBeVisible();

    // Add person is the page's only filled button: the introduction
    // editor's visually hidden skip link carries the filled style
    // in the DOM too, but it is a keyboard skip link, not an action.
    const filled = page
      .locator("main .MuiButton-contained")
      .filter({ hasNotText: "Skip to" });
    await expect(filled).toHaveCount(1);
    await expect(filled.first()).toHaveText("Add person");

    // Each Add name appears once on the page, in the panel: the
    // sections' own Add buttons are hidden while the panel shows.
    for (const name of [
      "Add person",
      "Add place",
      "Add lore entry",
      "Add table",
      "Write the introduction",
    ]) {
      await expect(
        page.getByRole("button", { name, exact: true })
      ).toHaveCount(1);
    }
    await expect(
      page
        .locator("#playset-section-npcs")
        .getByRole("button", { name: "Add person", exact: true })
    ).toHaveCount(0);
    await expect(
      page
        .locator("#playset-section-locations")
        .getByRole("button", { name: "Add place", exact: true })
    ).toHaveCount(0);
    await expect(
      page
        .locator("#playset-section-lore")
        .getByRole("button", { name: "Add lore entry", exact: true })
    ).toHaveCount(0);
    await expect(
      page
        .locator("#playset-section-tables")
        .getByRole("button", { name: "Add table", exact: true })
    ).toHaveCount(0);
  });

  test("adding an NPC from the panel removes the panel and enables Start campaign", async ({
    page,
  }) => {
    const playsetName = `E2E Empty Panel Add ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    await createPlaysetThroughUi(page, playsetName);

    await expect(page.getByText(PANEL_TEXT, { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Add person", exact: true })
      .click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form
      .getByLabel("Name", { exact: true })
      .fill(`E2E Panel Keeper ${stamp}`);
    await form.getByRole("button", { name: "Save", exact: true }).click();

    await expect(
      page.getByRole("heading", { name: `E2E Panel Keeper ${stamp}` })
    ).toBeVisible();
    await expect(page.getByText(PANEL_TEXT, { exact: true })).toHaveCount(0);
    await expect(page.getByText(START_LINE, { exact: true })).toHaveCount(0);

    const startCampaign = page.getByRole("link", {
      name: "Start campaign",
      exact: true,
    });
    await expect(startCampaign).toBeVisible();
    await expect(startCampaign).toHaveClass(/MuiButton-contained/);

    // The NPCs section's own Add button is back.
    await expect(
      page
        .locator("#playset-section-npcs")
        .getByRole("button", { name: "Add person", exact: true })
    ).toBeVisible();
  });

  test("at 390x844 Add person is in view on load and the layout check passes on the empty adventure", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Empty Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    const adventure = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    if (adventure.error || !adventure.data) {
      throw new Error(
        `e2e: could not insert the adventure: ${adventure.error?.message}`
      );
    }
    const playsetId = adventure.data.id;

    await signInAs(page, config, creator, `/adventures/${playsetId}`);

    await expect(page.getByText(PANEL_TEXT, { exact: true })).toBeVisible();
    const addPerson = page.getByRole("button", {
      name: "Add person",
      exact: true,
    });
    await expect(addPerson).toBeVisible();
    await layoutCheck(page, addPerson);
  });
});
