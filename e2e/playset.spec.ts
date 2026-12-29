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
 * One playset's page (#362, spec #250): opening a playset from the
 * Playsets page shows its name, description and introduction. Its
 * creator edits the introduction (it survives a reload) and deletes
 * the playset; another signed-in user reads it all with no edit or
 * delete controls.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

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

test.describe("playset page", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];
  const creatorTag = "e2e-playset-creator";
  const otherTag = "e2e-playset-other";

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, creatorTag);
    otherPerson = await createPerson(config, otherTag);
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

  test("the creator opens the playset from the list, writes its description and introduction, and they survive a reload", async ({
    page,
  }) => {
    const playsetName = `E2E Playset Page Edit ${stamp}`;
    const descriptionText = `E2E description ${stamp}`;
    const introductionText = `E2E introduction opening ${stamp}`;
    createdPlaysetNames.push(playsetName);

    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    // The header shows the name as its heading (#734).
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();

    // The creator writes the description through the pencil dialog.
    await page
      .getByRole("button", { name: "Edit name and description" })
      .click();
    const editDialog = page.getByRole("dialog");
    await editDialog.getByLabel("Description").fill(descriptionText);
    await editDialog.getByRole("button", { name: "Save" }).click();

    const introduction = page.getByRole("textbox", {
      name: "Introduction",
    });
    await introduction.click();
    await introduction.fill(introductionText);
    await introduction.blur();

    // Saving takes a moment; a reload showing the text proves it landed.
    await expect
      .poll(
        async () => {
          const { data } = await adminClient(config)
            .from("playsets")
            .select("introduction,description")
            .eq("id", playsetId)
            .maybeSingle();
          return data;
        },
        { timeout: 15_000 }
      )
      .toMatchObject({
        description: descriptionText,
        introduction: introductionText,
      });

    await page.reload();
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(descriptionText)).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Introduction" })
    ).toContainText(introductionText);
  });

  test("another signed-in user reads the playset with no edit or delete controls", async ({
    page,
  }) => {
    const playsetName = `E2E Playset Page Read ${stamp}`;
    const descriptionText = `E2E description read ${stamp}`;
    const introductionText = `E2E introduction read ${stamp}`;
    createdPlaysetNames.push(playsetName);

    // The creator makes the playset and writes its description and
    // introduction through the API, so this test stands alone.
    const { data: playset, error } = await creator.client
      .from("playsets")
      .insert({
        name: playsetName,
        creator: creator.userId,
        description: descriptionText,
        introduction: introductionText,
      })
      .select("id")
      .single();
    if (error) throw error;
    const playsetId = playset.id;

    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(descriptionText)).toBeVisible();
    await expect(page.getByText(introductionText)).toBeVisible();

    // No pencil, no edit fields, and no More actions menu (#734):
    // another user sees no edit or delete controls.
    await expect(
      page.getByRole("button", { name: "Edit name and description" })
    ).toHaveCount(0);
    await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Description")).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Introduction" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "More actions" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Delete playset" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("menuitem", { name: "Delete" })
    ).toHaveCount(0);
  });

  test("the creator deletes the playset and it leaves the list", async ({
    page,
  }) => {
    const playsetName = `E2E Playset Page Delete ${stamp}`;
    createdPlaysetNames.push(playsetName);

    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    // Delete sits in the More actions menu, apart from Export (#734).
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page).toHaveURL(/\/adventures$/);
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: playsetName })
    ).toHaveCount(0);

    const { data } = await adminClient(config)
      .from("playsets")
      .select("id")
      .eq("id", playsetId)
      .maybeSingle();
    expect(data).toBeNull();
  });
});
