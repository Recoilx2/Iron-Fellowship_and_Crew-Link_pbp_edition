import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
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
import { layoutCheck } from "./layoutCheck";

/**
 * The Adventures page (spec #707, ticket #733): New adventure asks
 * for a name in a dialog and lands on the new adventure's page at
 * its /adventures address; Import adventure takes a dropped export
 * zip down the same path as picking it, and a dropped PNG is refused
 * in plain words with nothing imported. At 390x844 New adventure is
 * in view on load and the shared layout check passes; at 1440x900 it
 * passes without its touch-size part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const createdName = `The Drowned Coast ${stamp}`;
const sourceName = `E2E Adventures Source ${stamp}`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

// A 1x1 PNG: small enough to inline, real enough to be a picture.
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

/**
 * Delivers a file drag to a drop zone the way the browser does: a
 * DataTransfer holding the file, then the named drag events on the
 * element. The helper lives in this spec -- ticket #733 keeps its
 * browser helpers out of e2e/fixtures.ts.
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

function dropZone(page: Page): Locator {
  return page
    .getByRole("group", { name: "Import an adventure zip" })
    .getByTestId("drop-target-zone");
}

test.describe("adventures page", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let sourceId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-adventures-gm");

    const source = await gm.client
      .from("playsets")
      .insert({
        name: sourceName,
        creator: gm.userId,
        description: `E2E adventures source ${stamp}`,
      })
      .select("id")
      .single();
    if (source.error) {
      throw new Error(
        `e2e: could not create source adventure: ${source.error.message}`
      );
    }
    sourceId = source.data.id;
  });

  test.afterAll(async () => {
    if (config) {
      // The seeded source and its dropped import share the name.
      await adminClient(config)
        .from("playsets")
        .delete()
        .in("name", [createdName, sourceName]);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("New adventure asks for a name and lands on the new adventure's page", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/adventures");

    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(
        "An adventure holds the people, places, lore and tables a campaign starts from."
      )
    ).toBeVisible();

    await page
      .getByRole("button", { name: "New adventure", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Adventure name").fill(createdName);
    await dialog.getByRole("button", { name: "Create", exact: true }).click();

    await expect(page).toHaveURL(/\/adventures\/[^/]+$/);
    await expect(
      page.getByRole("heading", { name: createdName, exact: true })
    ).toBeVisible();
  });

  test("a dropped adventure zip imports as picking it would", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/adventures/${sourceId}`);
    await expect(
      page.getByRole("heading", { name: sourceName, exact: true })
    ).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Export" }).click();
    const download = await downloadPromise;
    const path = await download.path();
    if (!path) {
      throw new Error("e2e: export produced no download file");
    }

    await page.goto("/adventures");
    const headings = page.getByRole("heading", {
      name: sourceName,
      exact: true,
    });
    await expect(headings).toHaveCount(1);

    await dropFile(dropZone(page), {
      name: download.suggestedFilename(),
      mimeType: "application/zip",
      buffer: readFileSync(path),
    });

    // The imported copy joins the seeded adventure under the same name.
    await expect(headings).toHaveCount(2, { timeout: 30_000 });
  });

  test("a dropped PNG shows the plain reason and imports nothing", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/adventures");
    const rows = page.getByRole("heading", { level: 2 });
    await expect(rows.first()).toBeVisible();
    const before = await rows.count();

    await dropFile(dropZone(page), {
      name: "picture.png",
      mimeType: "image/png",
      buffer: tinyPng,
    });

    await expect(
      page.getByText("That file is a PNG; pick an adventure zip")
    ).toBeVisible();
    await expect(rows).toHaveCount(before);
  });

  test("at 390x844 New adventure is in view on load and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, "/adventures");

    const newAdventure = page
      .getByRole("button", { name: "New adventure", exact: true })
      .first();
    await expect(newAdventure).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Import adventure", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();

    await layoutCheck(page, newAdventure);
  });

  test("at 1440x900 the layout check passes without its touch-size part", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/adventures");

    const newAdventure = page
      .getByRole("button", { name: "New adventure", exact: true })
      .first();
    await expect(newAdventure).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();

    await layoutCheck(page, newAdventure, { touchSize: false });
  });
});
