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
 * A playset's Content filters section (#375, spec #250; plain-words
 * rework #747): its creator reads what filters do first, picks a
 * preset and writes rule lines under a collapsed Advanced, saves
 * them, and sees them again after a reload; an adventure suggesting
 * Starforged sees only Starforged's fitting presets and no rule
 * syntax until Advanced opens; a malformed line is flagged with its
 * line number as it is typed, before saving; another signed-in user
 * sees no Content filters section at all.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

const ruleLines = [
  "!asset:** [sundered_isles.supernatural=true]",
  "oracle_rollable:** [_core.technological=true]",
];

/** Polls the stored content_filter row until it matches, proving a save landed. */
async function expectStoredFilter(
  config: StackConfig,
  playsetId: string,
  expected: unknown
) {
  await expect
    .poll(
      async () => {
        const { data, error } = await adminClient(config)
          .from("playsets")
          .select("content_filter")
          .eq("id", playsetId)
          .maybeSingle();
        if (error) throw error;
        return data?.content_filter;
      },
      { timeout: 15_000 }
    )
    .toEqual(expected);
}

/** Opens the collapsed Advanced holding the rule field and its examples (#747). */
async function openAdvanced(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: /^Advanced/ }).click();
  await expect(page.getByLabel("Content filter rules")).toBeVisible();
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

test.describe("playset content filters", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-filter-creator");
    otherPerson = await createPerson(config, "e2e-playset-filter-other");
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

  test("the creator saves a preset and two rule lines, and they survive a reload", async ({
    page,
  }) => {
    const playsetName = `E2E Playset Filter Save ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await expect(
      page.getByRole("heading", { name: "Content filters" })
    ).toBeVisible();

    // What filters do, in words, stands first (#747).
    await expect(
      page.getByText(
        "Content filters hide moves, oracle tables and assets from campaigns started from this adventure, such as supernatural assets in a grounded game. They only change what can be picked: nobody loses anything they already have."
      )
    ).toBeVisible();

    // Every built-in preset is offered, grouped by its ruleset.
    await expect(page.getByText("Sundered Isles", { exact: true })).toBeVisible();
    await expect(page.getByText("Starforged", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("radio", { name: "Recommended for Sundered Isles" })
    ).toBeVisible();
    await expect(
      page.getByRole("radio", { name: "No technological" })
    ).toBeVisible();

    await page.getByRole("radio", { name: "No supernatural" }).click();
    // The rule field waits under Advanced (#747).
    await expect(page.getByLabel("Content filter rules")).toHaveCount(0);
    await openAdvanced(page);
    const rules = page.getByLabel("Content filter rules");
    await rules.fill(ruleLines.join("\n"));

    await page
      .getByRole("button", { name: "Save content filters" })
      .click();

    // Saving takes a moment; the stored row proves it landed.
    await expectStoredFilter(config, playsetId, {
      presetId: "no-supernatural",
      lines: ruleLines,
    });

    await page.reload();
    await expect(
      page.getByRole("radio", { name: "No supernatural" })
    ).toBeChecked();
    await openAdvanced(page);
    await expect(page.getByLabel("Content filter rules")).toHaveValue(
      ruleLines.join("\n")
    );

    // Choosing no preset and saving clears just the preset; the rule
    // lines stay.
    await page.getByRole("radio", { name: "No preset" }).click();
    await page
      .getByRole("button", { name: "Save content filters" })
      .click();
    await expectStoredFilter(config, playsetId, { lines: ruleLines });

    await page.reload();
    await expect(page.getByRole("radio", { name: "No preset" })).toBeChecked();
    await openAdvanced(page);
    await expect(page.getByLabel("Content filter rules")).toHaveValue(
      ruleLines.join("\n")
    );
  });

  test("an adventure suggesting Starforged sees only its fitting presets and no rule syntax until Advanced opens (#747)", async ({
    page,
  }) => {
    const playsetName = `E2E Playset Filter Starforged ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const { error } = await creator.client
      .from("playsets")
      .update({ suggested_ruleset_id: "starforged" })
      .eq("id", playsetId);
    expect(error).toBeNull();

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Content filters" })
    ).toBeVisible();
    await expect(
      page.getByText(/nobody loses anything they already have/)
    ).toBeVisible();

    // Starforged's own presets are offered under the explanation.
    await expect(
      page.getByRole("radio", { name: "No supernatural" })
    ).toBeVisible();
    await expect(
      page.getByRole("radio", { name: "No technological" })
    ).toBeVisible();

    // No rule field and no rule syntax anywhere until Advanced opens.
    await expect(page.getByLabel("Content filter rules")).toHaveCount(0);
    await expect(page.getByText(/!asset:\*\*/)).toHaveCount(0);

    await openAdvanced(page);
    await expect(
      page.getByText(/hides every supernatural asset/)
    ).toBeVisible();
  });

  test("at 390x844 the preset rows are at least 44 px high and nothing is wider than the screen (#747)", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Playset Filter Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    await createPlaysetThroughUi(page, playsetName);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Rules and filters/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Content filters" })
    ).toBeVisible();

    const rowHeight = await page
      .getByRole("radio", { name: "No supernatural" })
      .evaluate((el) => el.closest("label")?.getBoundingClientRect().height);
    expect(rowHeight).toBeGreaterThanOrEqual(44);

    await openAdvanced(page);
    await expect(
      page.getByText(/hides every supernatural asset/)
    ).toBeVisible();
    // The rule field and examples wrap within the phone width.
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth
        )
      )
      .toBe(true);
  });

  test("a malformed rule line is flagged with its line number before saving", async ({
    page,
  }) => {
    const playsetName = `E2E Playset Filter Malformed ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    await createPlaysetThroughUi(page, playsetName);

    await expect(
      page.getByRole("heading", { name: "Content filters" })
    ).toBeVisible();

    await openAdvanced(page);
    const rules = page.getByLabel("Content filter rules");
    await rules.fill(`${ruleLines[0]}\nnot a rule`);

    // No save is clicked: the flag appears as the line is typed,
    // with its number and the reason.
    await expect(
      page.getByText(/Line 2: expected \[!\]type:path-glob, got "not a rule"/)
    ).toBeVisible();
  });

  test("another signed-in user sees no Content filters section", async ({
    page,
  }) => {
    const playsetName = `E2E Playset Filter Outsider ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Content filters" })
    ).toHaveCount(0);
    await expect(page.getByLabel("Content filter rules")).toHaveCount(0);
    await expect(
      page.getByRole("radio", { name: "No supernatural" })
    ).toHaveCount(0);
  });
});
