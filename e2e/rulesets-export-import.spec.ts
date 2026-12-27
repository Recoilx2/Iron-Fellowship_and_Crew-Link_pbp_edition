import { readFileSync } from "node:fs";
import type { Locator } from "@playwright/test";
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
 * Rulesets export to and import from files (spec #247, ticket #289): a
 * ruleset on the rulesets page exports to a wrapper file, importing
 * that file as a new ruleset lists a second ruleset with the same
 * name, and an invalid file is refused with the first problem named
 * and nothing saved. The seeded own ruleset carries a minimal valid
 * Datasworn package so the catalogue load behind Export has content
 * to write.
 *
 * Import as new ruleset also takes a dropped file (spec #707, ticket
 * #735): an exported file dropped on it imports as picking it would, and
 * a dropped PNG is refused in plain words with nothing imported.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const exportedName = `E2E Exported Ruleset ${stamp}`;
const invalidName = `E2E Invalid Ruleset ${stamp}`;
const droppedName = `E2E Dropped Ruleset ${stamp}`;

// A 1x1 PNG: small enough to inline, real enough to be a picture.
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

/**
 * Delivers a file drag to a drop zone the way the browser does: a
 * DataTransfer holding the file, then the named drag events on the
 * element. The helper lives in this spec -- ticket #735 keeps its browser
 * helpers out of e2e/fixtures.ts.
 */
async function dropFile(
  target: Locator,
  file: { name: string; mimeType: string; buffer: Buffer }
): Promise<void> {
  await target.evaluate(
    (
      element,
      data: { name: string; mimeType: string; base64: string }
    ) => {
      const binary = atob(data.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], data.name, { type: data.mimeType }));
      for (const type of ["dragover", "drop"]) {
        element.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer,
          })
        );
      }
    },
    {
      name: file.name,
      mimeType: file.mimeType,
      base64: file.buffer.toString("base64"),
    }
  );
}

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
    for (const name of [exportedName, droppedName]) {
      const { error } = await gm.client
        .from("rulesets")
        .insert({
          name,
          creator: gm.userId,
          source: "user",
          content: validPackage(name),
          settings: { actionTotalCap: 12 },
        })
        .select()
        .single();
      if (error) {
        throw new Error(`e2e: could not create ruleset: ${error.message}`);
      }
    }
  });

  test.afterAll(async () => {
    if (gm) {
      // Both the seeded ruleset and its imported copy share the name.
      await adminClient(config)
        .from("rulesets")
        .delete()
        .in("name", [exportedName, droppedName]);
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

  test("imports an exported file dropped on Import as new ruleset, as picking it would", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    const headings = page.getByRole("heading", {
      name: droppedName,
      exact: true,
    });
    await expect(headings).toHaveCount(1);

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: `Export ${droppedName}` }).click();
    const download = await downloadPromise;
    const path = await download.path();
    if (!path) {
      throw new Error("e2e: export produced no download file");
    }

    const zone = page
      .getByRole("group", { name: "Import a ruleset file" })
      .getByTestId("drop-target-zone");
    await dropFile(zone, {
      name: download.suggestedFilename(),
      mimeType: "application/json",
      buffer: readFileSync(path),
    });

    // The dropped file's ruleset joins the seeded one under the same name.
    await expect(headings).toHaveCount(2);
  });

  test("a dropped PNG shows the plain reason and imports nothing", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    const rows = page.getByRole("heading", { level: 2 });
    await expect(
      page.getByRole("heading", { name: exportedName, exact: true }).first()
    ).toBeVisible();
    const before = await rows.count();

    const zone = page
      .getByRole("group", { name: "Import a ruleset file" })
      .getByTestId("drop-target-zone");
    await dropFile(zone, {
      name: "picture.png",
      mimeType: "image/png",
      buffer: tinyPng,
    });

    await expect(
      page.getByText("That file is a PNG; pick a ruleset file (.json)")
    ).toBeVisible();
    await expect(rows).toHaveCount(before);
  });
});
