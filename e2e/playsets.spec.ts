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

/**
 * The playsets page (#389, spec #250): a signed-in user creates a
 * playset from a name and it appears in every signed-in user's list,
 * naming its creator. The page is linked from the user settings menu.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("playsets page", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  const stamp = Date.now();
  const playsetName = `E2E Playset ${stamp}`;
  // A person's tag is their profile display name (see fixtures).
  const creatorTag = "e2e-playsets-creator";
  const otherTag = "e2e-playsets-other";

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, creatorTag);
    otherPerson = await createPerson(config, otherTag);
  });

  test.afterAll(async () => {
    if (config) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("name", playsetName);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  async function openSettingsMenu(page: Page): Promise<void> {
    await page.getByRole("button", { name: "User Settings" }).first().click();
    await expect(
      page.getByRole("menuitem", { name: "Playsets" })
    ).toBeVisible();
  }

  test("one user creates a playset by name and it is listed for them as creator", async ({
    page,
  }) => {
    await signInAs(page, config, creator, "/adventures");

    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();

    await page
      .getByRole("button", { name: "New adventure", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Adventure name").fill(playsetName);
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page).toHaveURL(/\/adventures\/[^/]+$/);

    await page.goto("/adventures");
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: playsetName })
        .getByText(`by ${creatorTag}`)
    ).toBeVisible();
  });

  test("another signed-in user sees the playset in the list", async ({
    page,
  }) => {
    await signInAs(page, config, otherPerson, "/adventures");

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: playsetName })
        .getByText(`by ${creatorTag}`)
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: playsetName })
        .getByText(`by ${otherTag}`)
    ).toHaveCount(0);
  });

  test("the settings menu links to the playsets page", async ({ page }) => {
    await signInAs(page, config, creator, "/campaigns");
    await openSettingsMenu(page);
    await page.getByRole("menuitem", { name: "Playsets" }).click();
    await expect(page).toHaveURL(/\/adventures$/);
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();
  });
});
