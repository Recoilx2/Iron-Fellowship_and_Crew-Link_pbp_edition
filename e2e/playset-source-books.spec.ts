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
import { createPlaysetThroughUi } from "./playsetSteps";
import { dropFile, type DropFile } from "./dropFiles";

/**
 * An adventure's creator adds or replaces a source book from a Markdown
 * file (#848, spec #708, user story 12): the Source books section's
 * drop zone takes `drowned-bell.md` through the shared drop target, the
 * dialog asks for the title filled from the file's first heading, and
 * Save stages the book's sections and applies a document holding only
 * that book. The book then lists with its title, its section count and
 * its size, and the section list counts it. Replacing it with an edited
 * file keeps its key, so a scene's passage link resolves again by
 * section key, and lands the new file's headings. A file over 5 MB is
 * refused in plain words with nothing added. At 390x844 the dialog
 * opens full screen in the shared form frame with Save in view and the
 * shared layout check passes.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/** The book the creator first adds: one heading per section, four in all. */
const DROWNED_BELL = `# The Drowned Bell

Saltmere keeps its accounts in a ledger of tides. The bell of the abbey
has rung beneath the waves for three nights.

## The harbour at dusk

The ferry grinds against a jetty that should be dry.

## Rumours at the inn

Nobody in Saltmere will say the bell's name after dark.

## The bell tower

Above the harbour, the abbey tower stands empty.
`;

/** The same book, edited: one more heading, and one heading reworded. */
const DROWNED_BELL_REVISED = `${DROWNED_BELL.replace(
  "Rumours at the inn",
  "Rumours in the taproom"
)}
## The wrack line

At low tide the harbour shows what the bell has taken.
`;

const bookFile: DropFile = {
  name: "drowned-bell.md",
  mimeType: "text/markdown",
  buffer: Buffer.from(DROWNED_BELL, "utf8"),
};

const revisedBookFile: DropFile = {
  name: "drowned-bell.md",
  mimeType: "text/markdown",
  buffer: Buffer.from(DROWNED_BELL_REVISED, "utf8"),
};

// Six megabytes of text: over the 5 MB limit the picker and the drop
// zone share, refused in the drop target's own plain words.
const oversizeFile: DropFile = {
  name: "the-whole-campaign.md",
  mimeType: "text/markdown",
  buffer: Buffer.alloc(6 * 1024 * 1024, "a"),
};

test.describe("an adventure's source books", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-source-books");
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
  });

  /** The adventure's books as the database holds them, newest read last. */
  async function storedBooks(playsetId: string) {
    const { data, error } = await adminClient(config)
      .from("playset_books")
      .select("id, key, title, size_bytes")
      .eq("playset_id", playsetId);
    expect(error).toBeNull();
    return data ?? [];
  }

  /** Every section key of one stored book, in its order. */
  async function storedSectionKeys(bookId: string) {
    const { data, error } = await adminClient(config)
      .from("playset_book_sections")
      .select("key, position")
      .eq("book_id", bookId)
      .order("position", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []).map((row) => row.key as string);
  }

  test("the creator drops a Markdown book, finds it listed with its sections, and replacing it keeps its key", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    const playsetName = `E2E Source Book Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=books`
    );

    // The empty section carries the drop zone itself.
    await expect(
      page.getByRole("heading", { name: "Source books", exact: true })
    ).toBeVisible();
    await expect(
      page.getByText("No source books yet.", { exact: true })
    ).toBeVisible();

    const dropZone = page.getByTestId("drop-target-zone").first();
    await expect(dropZone).toBeVisible();
    await dropFile(dropZone, bookFile);

    // The dialog asks for the title, filled from the file's first heading.
    const addDialog = page.getByRole("dialog");
    await expect(addDialog).toBeVisible();
    await expect(addDialog.getByRole("heading")).toContainText(
      "Add source book"
    );
    const titleField = addDialog.getByLabel("Title", { exact: true });
    await expect(titleField).toHaveValue("The Drowned Bell");

    await addDialog
      .getByRole("button", { name: "Save", exact: true })
      .click();

    // The book lists with its title, its section count and its size.
    await expect(addDialog).toBeHidden();
    const bookHeading = page.getByRole("heading", {
      name: "The Drowned Bell",
      exact: true,
    });
    await expect(bookHeading).toBeVisible();
    await expect(page.getByText(/^4 sections · /)).toBeVisible();

    // The section list counts it, and the panel offers Add source book.
    await expect(
      page
        .getByRole("navigation", { name: "Adventure sections" })
        .getByRole("button", { name: /^Source books 1$/ })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add source book", exact: true })
    ).toBeVisible();

    // It landed as one book of four sections, its key made from the title.
    const books = await storedBooks(playsetId);
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({
      key: "the-drowned-bell",
      title: "The Drowned Bell",
    });
    expect(await storedSectionKeys(books[0]!.id)).toEqual([
      "the-drowned-bell",
      "the-harbour-at-dusk",
      "rumours-at-the-inn",
      "the-bell-tower",
    ]);
    expect(books[0]!.size_bytes).toBe(
      Buffer.byteLength(DROWNED_BELL, "utf8")
    );

    // Replace takes a new file for that book and keeps its key.
    await page
      .getByRole("button", { name: "Replace The Drowned Bell" })
      .click();
    const replaceDialog = page.getByRole("dialog");
    await expect(replaceDialog).toBeVisible();
    await expect(replaceDialog.getByRole("heading")).toContainText(
      "Replace The Drowned Bell"
    );
    await dropFile(
      replaceDialog.getByTestId("drop-target-zone").first(),
      revisedBookFile
    );
    await expect(
      replaceDialog.getByLabel("Title", { exact: true })
    ).toHaveValue("The Drowned Bell");
    await replaceDialog
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await expect(replaceDialog).toBeHidden();

    // Five sections now, and the same book under the same key.
    await expect(page.getByText(/^5 sections · /)).toBeVisible();
    const replaced = await storedBooks(playsetId);
    expect(replaced).toHaveLength(1);
    expect(replaced[0]!.key).toBe("the-drowned-bell");
    expect(replaced[0]!.id).toBe(books[0]!.id);
    expect(await storedSectionKeys(replaced[0]!.id)).toEqual([
      "the-drowned-bell",
      "the-harbour-at-dusk",
      "rumours-in-the-taproom",
      "the-bell-tower",
      "the-wrack-line",
    ]);
  });

  test("a file over 5 MB is refused in plain words and nothing is added", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    const playsetName = `E2E Source Book Oversize ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=books`
    );

    await dropFile(page.getByTestId("drop-target-zone").first(), oversizeFile);

    await expect(
      page.getByText("That file is 6 MB; the limit is 5 MB")
    ).toBeVisible();
    // Nothing was read, so no dialog opened, and nothing was written.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByText("No source books yet.", { exact: true })
    ).toBeVisible();
    expect(await storedBooks(playsetId)).toEqual([]);
  });

  test("at 390x844 the dialog opens full screen with Save in view and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Source Book Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Source books/ })
      .click();

    // The empty section's drop zone opens the dialog without a file, so
    // the dialog carries its own drop zone and the title field.
    const addSourceBook = page.getByRole("button", {
      name: "Add source book",
      exact: true,
    });
    await expect(addSourceBook).toBeVisible();
    await addSourceBook.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const box = await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(box.width).toBe(390);
    expect(box.height).toBe(844);

    // Tapping Add source book scrolled the page behind the dialog to
    // bring the button into view; the shared layout check reads the
    // form with the page at its top, as the threats form's test does.
    await page.evaluate(() => window.scrollTo(0, 0));

    await layoutCheck(
      page,
      dialog.getByRole("button", { name: "Save", exact: true })
    );

    // A Markdown file dropped in the dialog fills the title from its
    // first heading, and Save adds the book.
    await dropFile(
      dialog.getByTestId("drop-target-zone").first(),
      bookFile
    );
    await expect(
      dialog.getByLabel("Title", { exact: true })
    ).toHaveValue("The Drowned Bell");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "The Drowned Bell", exact: true })
    ).toBeVisible();
    // With books, the panel's Add source book is a button under the
    // section's title row, full width on a phone.
    await expect(
      page.getByRole("button", { name: "Add source book", exact: true })
    ).toBeVisible();
    expect(await storedBooks(playsetId)).toHaveLength(1);
  });
});
