import { test, expect } from "./test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  deleteAdventureWithFiles,
  fixtureManifest,
  packageZipFile,
} from "./packageImport";

/**
 * Importing an adventure package from a zip (#871, user stories 15
 * and 16, spec #708): the invented fixture — "The Drowned Bell" —
 * goes in through Import adventure, the dialog shows what the
 * package holds, and Import lands the adventure with its chapters,
 * scenes, people, places, threats, handouts, pictures and its source
 * book. A package with one broken reference comes back naming the
 * file, the item and the field, and creates nothing.
 *
 * The summary's counts are read on the page before importing; the
 * adventure's Story and Threats sections are then opened as the
 * person who imported it. The Handouts, Pictures and Source books
 * sections are still the empty placeholders of #802 (their own
 * tickets fill them), so what the import wrote for those kinds is
 * read back through the importer's own client, never through the API
 * as the only proof of a kind a screen shows.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const personLocalPart = `e2e-package-import-${stamp}`;

/** The address of a new adventure's page: `/adventures/<id>`. */
const ADVENTURE_URL = /\/adventures\/[0-9a-f-]{36}/;

/** The importer's new adventure's id, taken from its page's address. */
function adventureIdOf(url: string): string {
  const id = /\/adventures\/([0-9a-f-]{36})/.exec(url)?.[1];
  if (!id) {
    throw new Error(`e2e: the import did not open an adventure page: ${url}`);
  }
  return id;
}

test.describe("package import", () => {
  // The imported places and people carry their pictures as library
  // pictures, so the adventure page's legacy item-picture reader asks
  // the item folder for a file that now lives in the library instead:
  // it logs a 400 and leaves the picture absent. Showing a library
  // picture on an item is #846's; this spec imports what an import
  // writes today, so the two lines are allowed here.
  test.use({
    allowedConsoleErrors: {
      errors: [
        {
          pattern: /^Failed to load resource: the server responded with a status of 400 \(/,
          reason:
            "the adventure page's legacy item-picture reader asks for a file the import stored in the picture library; showing library pictures on items is #846",
        },
        {
          pattern: /^useResolvedPlaysetImageUrl /,
          reason:
            "same read: the app logs the missing legacy item picture while the imported library picture record is what the import wrote (#846)",
        },
      ],
    },
  });
  let config: StackConfig;
  let importer: E2EPerson;
  const importedIds: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    importer = await createPerson(config, personLocalPart);
  });

  test.afterAll(async () => {
    for (const id of importedIds) {
      await deleteAdventureWithFiles(config, id).catch(() => {});
    }
    if (importer) {
      await deletePerson(config, importer.userId).catch(() => {});
    }
  });

  test("imports the fixture zip from its one top-level folder and lands its chapters, scenes, threats, handouts, pictures and book", async ({
    page,
  }) => {
    await signInAs(page, config, importer, "/adventures");

    await page
      .getByLabel("Import adventure file")
      .setInputFiles(
        await packageZipFile({ topFolder: "the-drowned-bell" })
      );

    // The summary names the adventure and counts every kind it holds.
    const dialog = page.getByRole("dialog", { name: "Import adventure" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText("This package holds The Drowned Bell.")
    ).toBeVisible();
    const counts = dialog.getByRole("list", { name: "Package contents" });
    for (const line of [
      "1 source book",
      "3 pictures",
      "2 places",
      "2 NPCs",
      "2 lore entries",
      "2 random tables",
      "2 handouts",
      "2 threats",
      "2 chapters",
      "2 scenes",
    ]) {
      await expect(counts.getByText(line, { exact: true })).toBeVisible();
    }

    await dialog.getByRole("button", { name: "Import" }).click();

    // The import opens the new adventure: its Story section carries
    // the fixture's two chapters and their scenes.
    await page.waitForURL(ADVENTURE_URL, { timeout: 60_000 });
    const playsetId = adventureIdOf(page.url());
    importedIds.push(playsetId);

    await expect(
      page.getByRole("heading", { name: "The Drowned Bell", exact: true })
    ).toBeVisible();
    const arrival = page.getByRole("region", { name: "Chapter 1: Arrival" });
    await expect(
      arrival.getByRole("heading", { name: "The harbour at dusk", exact: true })
    ).toBeVisible();
    await expect(
      arrival.getByRole("heading", { name: "The bell tower", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Chapter 2: Aftermath" })
    ).toBeVisible();

    // Its threats section shows the choir with its rank, its goal and
    // what happens when its track fills.
    await expect(
      page.getByRole("heading", { name: "The Drowned Choir", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Formidable", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Ring the bell at the spring tide", { exact: true })
    ).toBeVisible();

    // Its places section shows both places.
    await expect(
      page.getByRole("heading", { name: "Saltmere Harbour", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Saltmere Abbey", exact: true })
    ).toBeVisible();

    // The kinds whose sections are still placeholders (#802) are read
    // back through the importer's own client: every one of them
    // landed, and the new adventure is private to its importer.
    const handouts = await importer.client
      .from("playset_handouts")
      .select("id", { count: "exact", head: true })
      .eq("playset_id", playsetId);
    expect(handouts.count).toBe(2);
    const pictures = await importer.client
      .from("playset_pictures")
      .select("id", { count: "exact", head: true })
      .eq("playset_id", playsetId);
    expect(pictures.count).toBe(3);
    const books = await importer.client
      .from("playset_books")
      .select("id,key,title")
      .eq("playset_id", playsetId)
      .single();
    expect(books.data?.key).toBe("main");
    expect(books.data?.title).toBe("The Drowned Bell");
    const sections = await importer.client
      .from("playset_book_sections")
      .select("id", { count: "exact", head: true })
      .eq("book_id", books.data!.id);
    expect(sections.count).toBeGreaterThan(1);
    const adventure = await importer.client
      .from("playsets")
      .select("creator,shared")
      .eq("id", playsetId)
      .single();
    expect(adventure.data?.creator).toBe(importer.userId);
    expect(adventure.data?.shared).toBe(false);
  });

  test("reports a scene's missing NPC by file, item and field, and creates nothing", async ({
    page,
  }) => {
    await signInAs(page, config, importer, "/adventures");

    const { count: before } = await importer.client
      .from("playsets")
      .select("id", { count: "exact", head: true })
      .eq("creator", importer.userId);

    const broken = await packageZipFile({
      edit: (files) => {
        const manifest = fixtureManifest() as {
          chapters: { scenes: { npcs: string[] }[] }[];
        };
        const scene = manifest.chapters[0]?.scenes[0];
        if (!scene) {
          throw new Error("e2e: the fixture has no first chapter scene");
        }
        scene.npcs = ["nobody"];
        files.set(
          "adventure.json",
          Buffer.from(JSON.stringify(manifest), "utf8")
        );
      },
    });

    await page.getByLabel("Import adventure file").setInputFiles(broken);

    const dialog = page.getByRole("dialog", { name: "Import adventure" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText("This package can't be imported yet. Nothing has been created.")
    ).toBeVisible();
    await expect(
      dialog
        .getByRole("list", { name: "Package problems" })
        .getByText(
          'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): npcs names "nobody", but no NPC has that key.',
          { exact: true }
        )
    ).toBeVisible();

    // No Import is offered, and nothing was created.
    await expect(dialog.getByRole("button", { name: "Import" })).toHaveCount(0);
    const { count: after } = await importer.client
      .from("playsets")
      .select("id", { count: "exact", head: true })
      .eq("creator", importer.userId);
    expect(after).toBe(before);
    await dialog.getByRole("button", { name: "Close" }).click();
  });

  test("opens the import full screen on a phone, with nothing wider than the screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, config, importer, "/adventures");

    await page
      .getByLabel("Import adventure file")
      .setInputFiles(await packageZipFile());

    const dialog = page.getByRole("dialog", { name: "Import adventure" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Import" })
    ).toBeVisible();

    // Full screen: the dialog fills the phone's width, the page does
    // not scroll sideways, and no visible part of the dialog reaches
    // past the screen's edges.
    const layout = await page.evaluate(() => {
      const dialogElement = document.querySelector<HTMLElement>(
        '[role="dialog"]'
      );
      const viewport = document.documentElement.clientWidth;
      const wide: string[] = [];
      if (dialogElement) {
        for (const element of [
          dialogElement,
          ...dialogElement.querySelectorAll("*"),
        ]) {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          if (rect.right > viewport + 1 || rect.left < -1) {
            wide.push(`${element.tagName.toLowerCase()} ${Math.round(rect.right)}`);
          }
        }
      }
      return {
        viewport,
        page: document.documentElement.scrollWidth,
        dialogWidth: dialogElement?.getBoundingClientRect().width ?? 0,
        wide,
      };
    });
    expect(layout.viewport).toBe(390);
    expect(layout.page).toBeLessThanOrEqual(layout.viewport);
    expect(layout.dialogWidth).toBe(390);
    expect(layout.wide).toEqual([]);

    await dialog.getByRole("button", { name: "Cancel" }).click();
  });
});
