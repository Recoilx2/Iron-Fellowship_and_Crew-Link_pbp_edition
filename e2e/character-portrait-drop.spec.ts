import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * Dropped files on the character portrait uploads (ticket #727, spec
 * #707): a picture dropped on the portrait upload while creating a
 * character opens the same crop step picking does and saves onto the new
 * character, a picture dropped on the portrait control in a character's
 * settings does the same there, and a dropped text file is refused in
 * plain words with nothing uploaded. The drop target's own checks are
 * covered by its unit tests and the dialogs' adoption by
 * portraitDropTarget.test.tsx; the browser proves what a user sees.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

// A 1x1 PNG: small enough to inline, real enough to upload.
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

interface DropFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/**
 * Delivers a file drag to the target the way the browser does: a
 * DataTransfer holding the file, then the named drag events on the
 * element. The helper lives in this spec -- ticket #727 keeps its browser
 * helpers out of e2e/fixtures.ts.
 */
async function dispatchDragEvents(
  target: Locator,
  file: DropFile,
  types: string[]
): Promise<void> {
  await target.evaluate(
    (
      element,
      data: { name: string; mimeType: string; base64: string; types: string[] }
    ) => {
      const binary = atob(data.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([bytes], data.name, { type: data.mimeType })
      );
      for (const type of data.types) {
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
      types,
    }
  );
}

const pngFile: DropFile = {
  name: "dropped.png",
  mimeType: "image/png",
  buffer: tinyPng,
};

const textFile: DropFile = {
  name: "notes.txt",
  mimeType: "text/plain",
  buffer: Buffer.from("not a picture"),
};

test.describe("character portrait drop target", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const createdCharacterIds: string[] = [];
  const stamp = Date.now();
  const createName = `E2E Drop Create ${stamp}`;
  const settingsName = `E2E Drop Settings ${stamp}`;
  const refuseName = `E2E Drop Refuse ${stamp}`;
  let settingsCharacterId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-portrait-drop");
    // The settings test's character, stored the way the create-character
    // call stores one (id, owner, name, stats, ruleset), so its sheet
    // builds like any fresh character's. Generated locally: INSERT ...
    // RETURNING re-checks the row through characters' self-referencing
    // SELECT policy and fails RLS (#69), as in lone-character-ruleset.
    settingsCharacterId = crypto.randomUUID();
    const { error } = await gm.client.from("characters").insert({
      id: settingsCharacterId,
      owner_id: gm.userId,
      name: settingsName,
      stats: { edge: 2, heart: 2, iron: 2, shadow: 2, wits: 2 },
      ruleset_id: "classic",
    });
    if (error) {
      throw new Error(`e2e: could not create settings character: ${error.message}`);
    }
    createdCharacterIds.push(settingsCharacterId);
  });

  test.afterAll(async () => {
    for (const characterId of createdCharacterIds) {
      // Best-effort cleanup: the test stack is torn down after the run.
      // supabase-js builders are thenables without .catch, so try/catch.
      try {
        await gm.client
          .from("character_assets")
          .delete()
          .eq("character_id", characterId);
        await gm.client.from("characters").delete().eq("id", characterId);
      } catch {
        // Best effort only.
      }
      const { data: files } = await gm.client.storage
        .from("portraits")
        .list(`${gm.userId}/${characterId}`)
        .catch(() => ({ data: null }));
      if (files && files.length > 0) {
        await gm.client.storage
          .from("portraits")
          .remove(files.map((file) => `${gm.userId}/${characterId}/${file.name}`))
          .catch(() => {});
      }
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  /**
   * Opens the create-character page and waits for its form: a fresh load,
   * then the Starforged pick, the way lone-character-ruleset.spec.ts
   * proves the flow (the form builds against the picked ruleset).
   */
  async function openCreatePage(page: Page): Promise<void> {
    await signInAs(page, config, gm, "/characters/create");
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Create your Character" })
    ).toBeVisible();
    const ruleset = page.getByLabel("Ruleset");
    await expect(ruleset).toContainText("Ironsworn");
    await ruleset.click();
    await page
      .getByRole("option", { name: "Starforged", exact: true })
      .click();
    // The form rebuilds against Starforged: its default-assets guidance
    // names the Starship asset.
    await expect(
      page.getByRole("alert").filter({ hasText: "Starship asset" })
    ).toBeVisible();
    await expect(page.getByLabel("Character Name")).toBeVisible();
  }

  /** Opens the create page's portrait uploader dialog. */
  async function openCreatePortraitDialog(page: Page) {
    await page
      .getByRole("button", { name: "Upload a Character Portrait" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Upload Portrait" })
    ).toBeVisible();
    return dialog;
  }

  /**
   * Fills and submits the rest of the create form: the Starship asset,
   * the name and custom stats, as the existing create-flow specs do (an
   * asset is required -- the create call reads the assets list).
   */
  async function submitCreateForm(page: Page, name: string): Promise<void> {
    await page.getByRole("button", { name: "Add Asset" }).click();
    const assetDialog = page.getByRole("dialog");
    await expect(assetDialog).toBeVisible();
    await assetDialog
      .getByRole("tab", { name: "Command Vehicle Assets" })
      .click();
    await assetDialog.getByRole("button", { name: "Select: Starship" }).click();

    await page.getByLabel("Character Name").fill(name);
    await page.getByText("Use custom stat values.").click();
    for (const stat of ["edge", "heart", "iron", "shadow", "wits"]) {
      await page.getByLabel(stat, { exact: true }).fill("2");
    }
    await page.getByRole("button", { name: "Create Character" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }

  /** The character row for a name, with its portrait setting. */
  async function characterRowByName(name: string) {
    const { data, error } = await gm.client
      .from("characters")
      .select("id,profile_image")
      .eq("name", name);
    if (error) {
      throw new Error(`e2e: could not read created character: ${error.message}`);
    }
    return (data ?? []) as {
      id: string;
      profile_image: { filename?: string } | null;
    }[];
  }

  test("dropping a picture on the portrait upload while creating a character saves it on the new character", async ({
    page,
  }) => {
    await openCreatePage(page);
    const dialog = await openCreatePortraitDialog(page);

    const zone = dialog.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();
    await expect(
      dialog.getByText("Drop a picture here or choose a file")
    ).toBeVisible();

    // Dragging over highlights the target; dropping clears the highlight.
    await dispatchDragEvents(zone, pngFile, ["dragenter", "dragover"]);
    await expect(zone).toHaveAttribute("data-drag-over", "true");
    await dispatchDragEvents(zone, pngFile, ["drop"]);
    await expect(zone).toHaveAttribute("data-drag-over", "false");
    await expect(dialog.getByRole("alert")).toHaveCount(0);

    // The dropped file opens the same crop step picking opens.
    await expect(dialog.locator("canvas")).toBeVisible();
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(dialog).toBeHidden();

    // The create page previews the dropped portrait, as picking would.
    await expect(page.getByAltText("Character Portrait").first()).toBeVisible();

    await submitCreateForm(page, createName);

    // The new character's sheet shows the portrait, loaded with the
    // viewer's own token as an object URL (ADR 0003).
    const portrait = page.getByAltText("Character Portrait").first();
    await expect(portrait).toBeVisible();
    await expect
      .poll(() => portrait.getAttribute("src"))
      .toMatch(/^blob:/);

    // And the stored row carries the portrait.
    let characterId = "";
    await expect
      .poll(async () => {
        const rows = await characterRowByName(createName);
        if (rows.length !== 1) return null;
        characterId = rows[0].id;
        return rows[0].profile_image?.filename ?? null;
      })
      .toBeTruthy();
    createdCharacterIds.push(characterId);
  });

  test("dropping a picture on the portrait control in a character's settings saves the new portrait", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/characters/${settingsCharacterId}`);
    await expect(
      page.getByRole("heading", { name: settingsName })
    ).toBeVisible();
    // No portrait yet.
    await expect(page.getByAltText("Character Portrait")).toHaveCount(0);

    await page.getByRole("button", { name: "Character Settings" }).click();
    await page
      .getByRole("menuitem", { name: "Change Name or Portrait" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", {
        name: "Change Character Name and Portrait",
      })
    ).toBeVisible();

    const zone = dialog.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();
    await expect(
      dialog.getByText("Drop a picture here or choose a file")
    ).toBeVisible();

    await dispatchDragEvents(zone, pngFile, ["dragenter", "dragover"]);
    await expect(zone).toHaveAttribute("data-drag-over", "true");
    await dispatchDragEvents(zone, pngFile, ["drop"]);
    await expect(zone).toHaveAttribute("data-drag-over", "false");
    await expect(dialog.getByRole("alert")).toHaveCount(0);

    // The dropped file opens the same crop step picking opens.
    await expect(dialog.locator("canvas")).toBeVisible();
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog).toBeHidden();

    // The sheet shows the new portrait once the row update lands.
    const portrait = page.getByAltText("Character Portrait").first();
    await expect(portrait).toBeVisible();
    await expect
      .poll(() => portrait.getAttribute("src"))
      .toMatch(/^blob:/);

    await expect
      .poll(async () => {
        const { data } = await gm.client
          .from("characters")
          .select("profile_image")
          .eq("id", settingsCharacterId)
          .single();
        return (
          (data?.profile_image as { filename?: string } | null)?.filename ??
          null
        );
      })
      .toBeTruthy();
  });

  test("dropping a text file on the portrait upload shows the plain reason and uploads nothing", async ({
    page,
  }) => {
    await openCreatePage(page);
    const dialog = await openCreatePortraitDialog(page);

    const zone = dialog.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();

    await dispatchDragEvents(zone, textFile, [
      "dragenter",
      "dragover",
      "drop",
    ]);

    // The refusal sits directly under the control, in plain words.
    await expect(dialog.getByRole("alert")).toHaveText(
      "That file is a text file; pick a PNG, JPEG or WebP picture"
    );
    await expect(zone).toHaveAttribute("data-drag-over", "false");
    // No crop step opened: nothing was taken.
    await expect(dialog.locator("canvas")).toHaveCount(0);

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    // The create page shows no portrait preview.
    await expect(page.getByAltText("Character Portrait")).toHaveCount(0);

    // Creating the character anyway stores no portrait.
    await submitCreateForm(page, refuseName);
    await expect(page.getByAltText("Character Portrait")).toHaveCount(0);
    const rows = await characterRowByName(refuseName);
    expect(rows).toHaveLength(1);
    expect(rows[0].profile_image).toBeNull();
    createdCharacterIds.push(rows[0].id);
  });

  test("the portrait drop control is at least 44 px high, fits a 390x844 screen, and keeps the dialog's save in view", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    // The settings dialog, whose save is "Save Changes".
    await signInAs(page, config, gm, `/characters/${settingsCharacterId}`);
    await expect(
      page.getByRole("heading", { name: settingsName })
    ).toBeVisible();
    await page.getByRole("button", { name: "Character Settings" }).click();
    await page
      .getByRole("menuitem", { name: "Change Name or Portrait" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", {
        name: "Change Character Name and Portrait",
      })
    ).toBeVisible();

    const zone = dialog.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();
    // A one-shot boundingBox() read is banned in e2e (it can race a
    // re-render and return null), so poll getBoundingClientRect reads.
    await expect
      .poll(() =>
        zone.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.height >= 44;
        })
      )
      .toBe(true);
    await expect
      .poll(() =>
        dialog
          .getByRole("group", { name: "Portrait upload" })
          .evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= window.innerWidth;
          })
      )
      .toBe(true);
    await expect
      .poll(() =>
        dialog
          .getByRole("button", { name: "Save Changes" })
          .evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return (
              rect.top >= 0 &&
              rect.bottom <= window.innerHeight &&
              rect.left >= 0 &&
              rect.right <= window.innerWidth
            );
          })
      )
      .toBe(true);
    await dialog.getByRole("button", { name: "Close Dialog" }).click();

    // The create-character portrait dialog, whose save is "Upload".
    await openCreatePage(page);
    const createDialog = await openCreatePortraitDialog(page);
    const createZone = createDialog.getByTestId("drop-target-zone");
    await expect(createZone).toBeVisible();
    await expect
      .poll(() =>
        createZone.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.height >= 44;
        })
      )
      .toBe(true);
    await expect
      .poll(() =>
        createDialog
          .getByRole("group", { name: "Portrait upload" })
          .evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= window.innerWidth;
          })
      )
      .toBe(true);
    await expect
      .poll(() =>
        createDialog
          .getByRole("button", { name: "Upload", exact: true })
          .evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return (
              rect.top >= 0 &&
              rect.bottom <= window.innerHeight &&
              rect.left >= 0 &&
              rect.right <= window.innerWidth
            );
          })
      )
      .toBe(true);
  });
});
