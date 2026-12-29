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
 * An adventure's Suggested ruleset field (#742, spec #707): in the
 * Rules and filters section, above the content filters, the creator
 * picks Starforged from a picker offering "None" and every ruleset
 * the catalogue offers campaigns, saving on change. A reload still
 * shows Starforged picked, another signed-in user reads
 * "Suggested ruleset: Starforged" with no picker, and at 390x844
 * the picker spans the width at least 44 px high.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

/** Polls the stored suggested_ruleset_id until it matches, proving a save landed. */
async function expectStoredSuggestion(
  config: StackConfig,
  playsetId: string,
  expected: string | null
) {
  await expect
    .poll(
      async () => {
        const { data, error } = await adminClient(config)
          .from("playsets")
          .select("suggested_ruleset_id")
          .eq("id", playsetId)
          .maybeSingle();
        if (error) throw error;
        return data?.suggested_ruleset_id;
      },
      { timeout: 15_000 }
    )
    .toEqual(expected);
}

/** Creates a playset through the UI as the signed-in creator and returns its id. */
async function createPlaysetThroughUi(
  page: import("@playwright/test").Page,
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

test.describe("playset suggested ruleset", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-suggested-creator");
    otherPerson = await createPerson(config, "e2e-playset-suggested-other");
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
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("the creator picks Starforged above the content filters, and it survives a reload", async ({
    page,
  }) => {
    const playsetName = `E2E Suggested Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const picker = page.getByLabel("Suggested ruleset", { exact: true });
    await expect(picker).toBeVisible();
    await expect(
      page.getByText(
        "New campaigns from this adventure start on this ruleset. Players can still pick another."
      )
    ).toBeVisible();

    // The field stands first in the Rules and filters section: above
    // the Content filters heading.
    const filtersHeading = page.getByRole("heading", {
      name: "Content filters",
    });
    await expect
      .poll(async () => {
        const [pickerTop, filtersTop] = await Promise.all([
          picker.evaluate((el) => el.getBoundingClientRect().top),
          filtersHeading.evaluate((el) => el.getBoundingClientRect().top),
        ]);
        return pickerTop < filtersTop;
      })
      .toBe(true);

    await picker.click();
    await page
      .getByRole("option", { name: "Starforged", exact: true })
      .click();

    // Saving on change lands in the stored row.
    await expectStoredSuggestion(config, playsetId, "starforged");

    await page.reload();
    await expect(
      page.getByLabel("Suggested ruleset", { exact: true })
    ).toContainText("Starforged");

    // Picking None clears the suggestion on change and saves null.
    await page
      .getByLabel("Suggested ruleset", { exact: true })
      .click();
    await page.getByRole("option", { name: "None", exact: true }).click();
    await expectStoredSuggestion(config, playsetId, null);

    await page.reload();
    await expect(
      page.getByLabel("Suggested ruleset", { exact: true })
    ).toContainText("None");
  });

  test("another signed-in user reads the suggestion line with no picker", async ({
    page,
  }) => {
    const playsetName = `E2E Suggested Outsider ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    // With no suggestion set, another user sees no line and no picker.
    await signInAs(page, config, otherPerson, `/adventures/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(/^Suggested ruleset:/)).toHaveCount(0);
    await expect(
      page.getByLabel("Suggested ruleset", { exact: true })
    ).toHaveCount(0);

    const { error } = await creator.client
      .from("playsets")
      .update({ suggested_ruleset_id: "starforged" })
      .eq("id", playsetId);
    expect(error).toBeNull();

    await page.reload();
    await expect(
      page.getByText("Suggested ruleset: Starforged", { exact: true })
    ).toBeVisible();
    await expect(
      page.getByLabel("Suggested ruleset", { exact: true })
    ).toHaveCount(0);
    await expect(
      page.getByRole("combobox", { name: "Suggested ruleset" })
    ).toHaveCount(0);
  });

  test("at 390x844 the picker spans the width and is at least 44 px high", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Suggested Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Rules and filters/ })
      .click();

    const picker = page.getByLabel("Suggested ruleset", { exact: true });
    await expect(picker).toBeVisible();
    // Spans the section's width (the phone viewport minus its
    // padding) and meets the 44 px touch height.
    await expect
      .poll(async () => {
        const [width, height] = await picker.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return [rect.width, rect.height];
        });
        return width > 300 && height >= 44;
      })
      .toBe(true);
  });
});
