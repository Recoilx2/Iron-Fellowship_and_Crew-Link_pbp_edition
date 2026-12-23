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
 * A playset's Content filters section (#375, spec #250): its creator
 * picks a preset and writes rule lines, saves them, and sees them
 * again after a reload; a malformed line is flagged with its line
 * number as it is typed, before saving; another signed-in user sees
 * no Content filters section at all.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("playset content filters", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId: string;
  const stamp = Date.now();
  const playsetName = `E2E Playset Filter ${stamp}`;
  const ruleLines = [
    "!asset:** [sundered_isles.supernatural=true]",
    "oracle_rollable:** [_core.technological=true]",
  ];
  const expectedFilter = {
    presetId: "no-supernatural",
    lines: ruleLines,
  };

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-filter-creator");
    otherPerson = await createPerson(config, "e2e-playset-filter-other");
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

  test("the creator saves a preset and two rule lines, and they survive a reload", async ({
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
      page.getByRole("heading", { name: "Content filters" })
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
    const rules = page.getByLabel("Content filter rules");
    await rules.fill(ruleLines.join("\n"));

    await page
      .getByRole("button", { name: "Save content filters" })
      .click();

    // Saving takes a moment; the stored row proves it landed.
    await expect
      .poll(
        async () => {
          const { data } = await adminClient(config)
            .from("playsets")
            .select("content_filter")
            .eq("id", playsetId)
            .maybeSingle();
          return data?.content_filter;
        },
        { timeout: 15_000 }
      )
      .toEqual(expectedFilter);

    await page.reload();
    await expect(
      page.getByRole("radio", { name: "No supernatural" })
    ).toBeChecked();
    await expect(page.getByLabel("Content filter rules")).toHaveValue(
      ruleLines.join("\n")
    );

    // Choosing no preset and saving clears just the preset; the rule
    // lines stay.
    await page.getByRole("radio", { name: "No preset" }).click();
    await page
      .getByRole("button", { name: "Save content filters" })
      .click();
    await expect
      .poll(
        async () => {
          const { data } = await adminClient(config)
            .from("playsets")
            .select("content_filter")
            .eq("id", playsetId)
            .maybeSingle();
          return data?.content_filter;
        },
        { timeout: 15_000 }
      )
      .toEqual({ lines: ruleLines });

    await page.reload();
    await expect(page.getByRole("radio", { name: "No preset" })).toBeChecked();
    await expect(page.getByLabel("Content filter rules")).toHaveValue(
      ruleLines.join("\n")
    );
  });

  test("a malformed rule line is flagged with its line number before saving", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: "Content filters" })
    ).toBeVisible();

    const rules = page.getByLabel("Content filter rules");
    await rules.fill(`${ruleLines[0]}\nnot a rule`);

    // No save is clicked: the flag appears as the line is typed.
    await expect(page.getByText(/Line 2:/)).toBeVisible();
  });

  test("another signed-in user sees no Content filters section", async ({
    page,
  }) => {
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
