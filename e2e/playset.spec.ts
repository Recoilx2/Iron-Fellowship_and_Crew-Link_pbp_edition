import { test, expect } from "@playwright/test";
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

test.describe("playset page", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId: string;
  const stamp = Date.now();
  const playsetName = `E2E Playset Page ${stamp}`;
  const descriptionText = `E2E description ${stamp}`;
  const introductionText = `E2E introduction opening ${stamp}`;
  const creatorTag = "e2e-playset-creator";
  const otherTag = "e2e-playset-other";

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

  test("the creator opens the playset from the list, writes its description and introduction, and they survive a reload", async ({
    page,
  }) => {
    await signInAs(page, config, creator, "/playsets");

    await page.getByLabel("Playset name").fill(playsetName);
    await page.getByRole("button", { name: "Create playset" }).click();

    await page.getByRole("link", { name: playsetName }).click();
    await expect(page).toHaveURL(/\/playsets\/[^/]+$/);
    playsetId = page.url().split("/").pop() ?? "";
    expect(playsetId.length).toBeGreaterThan(0);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();

    const description = page.getByLabel("Description");
    await description.fill(descriptionText);
    await description.blur();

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
    await expect(page.getByLabel("Description")).toHaveValue(descriptionText);
    await expect(
      page.getByRole("textbox", { name: "Introduction" })
    ).toContainText(introductionText);
  });

  test("another signed-in user reads the playset with no edit or delete controls", async ({
    page,
  }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(descriptionText)).toBeVisible();
    await expect(page.getByText(introductionText)).toBeVisible();

    await expect(page.getByLabel("Playset name")).toHaveCount(0);
    await expect(page.getByLabel("Description")).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Introduction" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Delete playset" })
    ).toHaveCount(0);
  });

  test("the creator deletes the playset and it leaves the list", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Delete playset" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page).toHaveURL(/\/playsets$/);
    await expect(
      page.getByRole("heading", { name: "Playsets", exact: true })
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
