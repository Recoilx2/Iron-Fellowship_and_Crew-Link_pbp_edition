import { readFileSync } from "node:fs";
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
 * Rulesets export to and import from files (spec #247, ticket #289): a
 * ruleset on the rulesets page exports to a wrapper file, importing
 * that file as a new ruleset lists a second ruleset with the same
 * name, and an invalid file is refused with the first problem named
 * and nothing saved. The seeded own ruleset carries a minimal valid
 * Datasworn package so the catalogue load behind Export has content
 * to write.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const exportedName = `E2E Exported Ruleset ${stamp}`;
const invalidName = `E2E Invalid Ruleset ${stamp}`;

function validPackage(title: string) {
  return {
    _id: "e2e_export_import",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title,
    url: "https://example.com/e2e-export-import",
    license: "https://creativecommons.org/licenses/by/4.0",
    date: "2026-11-27",
    authors: [{ name: "E2E" }],
    rules: {
      stats: {},
      condition_meters: {},
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    oracles: {},
    moves: {},
    assets: {},
  };
}

test.describe("rulesets export and import", () => {
  let config: StackConfig;
  let gm: E2EPerson;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-export-import");
    const { error } = await gm.client
      .from("rulesets")
      .insert({
        name: exportedName,
        creator: gm.userId,
        source: "user",
        content: validPackage(exportedName),
        settings: { actionTotalCap: 12 },
      })
      .select()
      .single();
    if (error) {
      throw new Error(`e2e: could not create ruleset: ${error.message}`);
    }
  });

  test.afterAll(async () => {
    if (gm) {
      // Both the seeded ruleset and its imported copy share the name.
      await adminClient(config)
        .from("rulesets")
        .delete()
        .eq("name", exportedName);
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("exports a ruleset and imports the file as a new ruleset with the same name", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: exportedName, exact: true })
    ).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page
      .getByRole("button", { name: `Export ${exportedName}` })
      .click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain(".ruleset.json");
    const path = await download.path();
    if (!path) {
      throw new Error("e2e: export produced no download file");
    }
    const wrapper = JSON.parse(readFileSync(path, "utf8")) as {
      format: string;
      version: number;
      name: string;
      settings: unknown;
      datasworn: { _id: string };
    };
    expect(wrapper.format).toBe("iron-fellowship-ruleset");
    expect(wrapper.version).toBe(1);
    expect(wrapper.name).toBe(exportedName);
    expect(wrapper.settings).toEqual({ actionTotalCap: 12 });
    expect(wrapper.datasworn._id).toBe("e2e_export_import");

    await page.getByRole("button", { name: "Import as new ruleset" }).click();
    await page
      .locator('input[aria-label="Import ruleset file"]')
      .setInputFiles(path);
    // The imported copy joins the seeded ruleset under the same name.
    await expect(
      page.getByRole("heading", { name: exportedName, exact: true })
    ).toHaveCount(2);
  });

  test("refuses an invalid file, naming the first problem, and lists no new ruleset", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: exportedName, exact: true }).first()
    ).toBeVisible();

    await page.getByRole("button", { name: "Import as new ruleset" }).click();
    await page.locator('input[aria-label="Import ruleset file"]').setInputFiles({
      name: "invalid.ruleset.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          format: "iron-fellowship-ruleset",
          version: 1,
          name: invalidName,
          settings: {},
          // A title of the wrong type is the first Datasworn problem.
          datasworn: { ...validPackage(invalidName), title: 42 },
        })
      ),
    });

    await expect(page.getByText(/Invalid Datasworn ruleset/)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: invalidName, exact: true })
    ).toHaveCount(0);
  });
});
