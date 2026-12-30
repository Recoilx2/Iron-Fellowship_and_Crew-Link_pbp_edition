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
 * An adventure's creator adds and edits random tables by hand
 * (#745, spec #707, following #743's NPC and #744's places/lore
 * pattern): Add table in the Random tables section's header and
 * Edit on each table open the one proposal edit form in hand mode
 * inside the shared form frame, showing the table's name, its die
 * and its rows. Saving writes the table through the adventure
 * item save call: a new table starts hidden from players with the
 * switch off. A table the shared checker refuses (a row with no
 * roll range) writes nothing and shows the checker's own words.
 * Editing a 1d8 table by adding a seventh row keeps the die. At
 * 390x844 the form opens full screen with Save in view and the
 * shared layout check passes.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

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

const RUMOUR_ROWS = [
  "A ferryman wants a favour before he rows",
  "A gull follows the boat the whole way over",
  "The harbormaster asks for the harbour toll",
  "Someone is selling oilskin maps of the bay",
  "A bell tolls from under the water",
  "The tide gate closes at dusk, no exceptions",
];

test.describe("playset random tables by hand", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(
      config,
      "e2e-playset-random-table-hand-creator"
    );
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

  test("the creator adds a 1d6 table with six rows, hidden from players, and a reload keeps every row", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Random Table Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const tablesPanel = page.locator("#playset-section-tables");

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=tables`
    );
    await page.getByRole("button", { name: "Add table" }).click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form.getByLabel("Name", { exact: true }).fill("Harbour rumours");
    await form.getByLabel("Die size", { exact: true }).fill("6");
    const switchControl = form.getByRole("checkbox", {
      name: "Players can see this",
    });
    await expect(switchControl).not.toBeChecked();
    await expect(
      form.getByText("New items start hidden from players.")
    ).toBeVisible();

    for (let index = 0; index < RUMOUR_ROWS.length; index += 1) {
      await form
        .getByRole("button", { name: "Add random table row" })
        .click();
      await form
        .getByLabel(`Row ${index + 1} low`, { exact: true })
        .fill(String(index + 1));
      await form
        .getByLabel(`Row ${index + 1} high`, { exact: true })
        .fill(String(index + 1));
      await form
        .getByLabel(`Row ${index + 1} result`, { exact: true })
        .fill(RUMOUR_ROWS[index]);
    }

    await form.getByRole("button", { name: "Save", exact: true }).click();

    const expectRumoursListed = async () => {
      await expect(
        tablesPanel.getByRole("heading", {
          name: "Harbour rumours",
          exact: true,
        })
      ).toBeVisible();
      await expect(
        tablesPanel.getByText("Hidden from players")
      ).toBeVisible();
      await expect(tablesPanel.getByText("Die: d6")).toBeVisible();
      for (let index = 0; index < RUMOUR_ROWS.length; index += 1) {
        await expect(
          tablesPanel.getByText(`${index + 1}: ${RUMOUR_ROWS[index]}`, {
            exact: true,
          })
        ).toBeVisible();
      }
    };
    await expectRumoursListed();

    await page.reload();
    await expectRumoursListed();
    await expect(
      tablesPanel.getByRole("heading", {
        name: "Harbour rumours",
        exact: true,
      })
    ).toHaveCount(1);
  });

  test("saving a table with an empty roll range shows the shared checker's refusal and writes nothing", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Random Table Refusal ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const tablesPanel = page.locator("#playset-section-tables");

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=tables`
    );
    await page.getByRole("button", { name: "Add table" }).click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form
      .getByLabel("Name", { exact: true })
      .fill("Silent harbour omens");
    await form.getByLabel("Die size", { exact: true }).fill("6");
    await form
      .getByRole("button", { name: "Add random table row" })
      .click();
    await form
      .getByLabel("Row 1 result", { exact: true })
      .fill("The ferryman will row you for a secret");
    // The row's roll range stays empty: the shared checker refuses
    // the table in its own words, and nothing is written.
    await form.getByRole("button", { name: "Save", exact: true }).click();

    await expect(
      form.getByText("Range 0 starts before 1.", { exact: true })
    ).toBeVisible();
    // What was typed is kept in the form.
    await expect(
      form.getByLabel("Row 1 result", { exact: true })
    ).toHaveValue("The ferryman will row you for a secret");

    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toBeHidden();

    await page.reload();
    await expect(
      tablesPanel.getByRole("heading", {
        name: "Silent harbour omens",
        exact: true,
      })
    ).toHaveCount(0);
  });

  test("editing a 1d8 table by adding a seventh row keeps the die at 1d8", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Random Table Edit ${stamp}`;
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

    const table = await creator.client
      .from("playset_random_tables")
      .insert({
        playset_id: playsetId,
        name: "Harbour omens",
        shared_with_players: false,
        die_size: 8,
        rows: [
          { low: 1, high: 3, result: "A gull cries twice" },
          { low: 4, high: 7, result: "The tide bell sounds" },
        ],
      })
      .select("id")
      .single();
    failOn("random table", table.error?.message);
    const tableId = table.data!.id;

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=tables`
    );
    await page
      .getByRole("button", { name: "Edit Harbour omens" })
      .click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await expect(form.getByLabel("Die size", { exact: true })).toHaveValue(
      "8"
    );
    await expect(
      form.getByLabel("Row 2 result", { exact: true })
    ).toHaveValue("The tide bell sounds");

    await form
      .getByRole("button", { name: "Add random table row" })
      .click();
    await form.getByLabel("Row 3 low", { exact: true }).fill("8");
    await form.getByLabel("Row 3 high", { exact: true }).fill("8");
    await form
      .getByLabel("Row 3 result", { exact: true })
      .fill("A lantern answers from the fog");
    await form.getByRole("button", { name: "Save", exact: true }).click();

    const tablesPanel = page.locator("#playset-section-tables");
    const expectOmensListed = async () => {
      await expect(
        tablesPanel.getByRole("heading", {
          name: "Harbour omens",
          exact: true,
        })
      ).toBeVisible();
      await expect(
        tablesPanel.getByText("Hidden from players")
      ).toBeVisible();
      // The die stays 1d8, with the new seventh row on it.
      await expect(tablesPanel.getByText("Die: d8")).toBeVisible();
      await expect(
        tablesPanel.getByText("1 - 3: A gull cries twice", { exact: true })
      ).toBeVisible();
      await expect(
        tablesPanel.getByText("8: A lantern answers from the fog", {
          exact: true,
        })
      ).toBeVisible();
    };
    await expectOmensListed();

    await page.reload();
    await expectOmensListed();

    const { data, error } = await adminClient(config)
      .from("playset_random_tables")
      .select("die_size,rows")
      .eq("id", tableId)
      .maybeSingle();
    expect(error).toBeNull();
    expect(data).toEqual({
      die_size: 8,
      rows: [
        { low: 1, high: 3, result: "A gull cries twice" },
        { low: 4, high: 7, result: "The tide bell sounds" },
        { low: 8, high: 8, result: "A lantern answers from the fog" },
      ],
    });
  });

  test("at 390x844 the form opens full screen with Save in view, rows stacked and the layout check passing", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Hand Random Table Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Random tables/ })
      .click();

    // Add table spans the panel width under the section title.
    const addTable = page.getByRole("button", { name: "Add table" });
    await expect(addTable).toBeVisible();
    await expect
      .poll(async () => {
        const width = await addTable.evaluate((el) =>
          el.getBoundingClientRect().width
        );
        return width > 300;
      })
      .toBe(true);

    await addTable.click();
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

    // A row stacks on a phone: its high field sits below its low
    // field, and its remove control is at least 44 px each way.
    await form
      .getByRole("button", { name: "Add random table row" })
      .click();
    const lowBox = await form
      .getByLabel("Row 1 low", { exact: true })
      .evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, left: rect.left };
      });
    const highBox = await form
      .getByLabel("Row 1 high", { exact: true })
      .evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, left: rect.left };
      });
    expect(highBox.top).toBeGreaterThan(lowBox.top);
    const removeBox = await form
      .getByRole("button", { name: "Remove row 1" })
      .evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      });
    expect(removeBox.width).toBeGreaterThanOrEqual(44);
    expect(removeBox.height).toBeGreaterThanOrEqual(44);
    await layoutCheck(
      page,
      form.getByRole("button", { name: "Save", exact: true })
    );
  });
});
