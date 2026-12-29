import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./test";
import { inventedTextPdf } from "../src/api-calls/testing/inventedPdf";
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
 * The builder's documents explain themselves (spec #707, ticket #773):
 * each document's tick carries the visible label "Use in this
 * conversation" (its accessible name adding the document's name), and
 * Upload document takes a dropped file through the shared drop target
 * down the same path a picked file takes -- a dropped PDF lists as
 * picking would, and a refused type shows the plain reason with
 * nothing uploaded. A builder holding documents passes the shared
 * layout check at phone size with Send as the main action, and at
 * desktop size without the touch-size part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const ADVENTURE_TEXT =
  "# Invented adventure\n\nWhen the lantern is lit, roll twice.\n";
const DOCUMENT_NAME = "invented-adventure.md";
const PDF_TEXT =
  "When the lantern is lit, roll twice and mark the harbour in ink.";
const PDF_NAME = "harbour-notes.pdf";
const REFUSED_NAME = "house-rules.docx";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

interface DropFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/**
 * Delivers a file drag to the target the way the browser does: a
 * DataTransfer holding the file, then the named drag events on the
 * element. The helper lives in this spec, not e2e/fixtures.ts (#773).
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

test.describe("builder document ticks and dropped documents", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let playsetId = "";
  // Short on purpose: the header's "Adventure: <name>" line must fit
  // one line at phone width or Send slips below the fold there.
  const playsetName = `E2E Ticks ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-builder-ticks-and-drop");

    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    playsetId = playset.data.id;

    // Seed the two documents the specs below read, as stored text in
    // the builder-documents bucket (what an upload stores), so no
    // test depends on an earlier test's uploads and a filtered run
    // still finds them.
    for (const [name, text] of [
      [DOCUMENT_NAME, ADVENTURE_TEXT],
      [PDF_NAME, PDF_TEXT],
    ] as const) {
      const seeded = await creator.client.storage
        .from("builder-documents")
        .upload(
          `${creator.userId}/playset-${playsetId}/${name}`,
          new Blob([text], { type: "text/plain" }),
          { upsert: true, contentType: "text/plain" }
        );
      if (seeded.error) {
        throw new Error(
          `e2e: could not seed the builder document ${name}: ${seeded.error.message}`
        );
      }
    }
  });

  test.afterAll(async () => {
    if (playsetId) {
      await adminClient(config)
        .storage.from("builder-documents")
        .remove([
          `${creator.userId}/playset-${playsetId}/${DOCUMENT_NAME}`,
          `${creator.userId}/playset-${playsetId}/${PDF_NAME}`,
          `${creator.userId}/playset-${playsetId}/${REFUSED_NAME}`,
        ])
        .catch(() => {});
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", playsetId)
        .then(() => undefined, () => undefined);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
  });

  /**
   * Opens this adventure's builder as its creator, documents area
   * shown. On a phone (#776) the builder opens on the Conversation
   * tab, so the Documents tab is pressed first; on desktop the
   * panels sit beside the conversation with no tabs.
   */
  async function openBuilder(page: Page) {
    await signInAs(page, config, creator, `/playsets/${playsetId}/builder`);
    await expect(page).toHaveURL(
      new RegExp(`/(playsets|adventures)/${playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const documentsTab = page.getByRole("tab", {
      name: "Documents",
      exact: true,
    });
    if (await documentsTab.count()) {
      await documentsTab.click();
    }
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    return page.getByRole("region", { name: "Documents" });
  }

  test("each document tick shows its visible label, and ticking by that label works", async ({
    page,
  }) => {
    const documents = await openBuilder(page);

    // Clicking Upload document opens the real file picker, and the
    // creator picks the invented Markdown file through it; it lists.
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      documents.getByRole("button", { name: "Upload document" }).click(),
    ]);
    await chooser.setFiles({
      name: DOCUMENT_NAME,
      mimeType: "text/markdown",
      buffer: Buffer.from(ADVENTURE_TEXT),
    });
    await expect(documents.getByText(DOCUMENT_NAME)).toBeVisible();

    // The tick's visible label sits beside it in the document's row
    // (scoped to that row: the seeded PDF's row carries the same words).
    const documentRow = documents
      .locator("li")
      .filter({ hasText: DOCUMENT_NAME });
    const label = documentRow.getByText("Use in this conversation", {
      exact: true,
    });
    await expect(label).toBeVisible();
    const tick = page.getByRole("checkbox", {
      name: `Use in this conversation: ${DOCUMENT_NAME}`,
    });
    await expect(tick).not.toBeChecked();

    // Ticking by the visible label ticks the document for the conversation.
    await label.click();
    await expect(tick).toBeChecked();
  });

  test("dropping a PDF on Upload document uploads it as picking would, and a refused type shows the plain reason with nothing uploaded", async ({
    page,
  }) => {
    const documents = await openBuilder(page);
    await expect(documents.getByText(DOCUMENT_NAME)).toBeVisible();

    const zone = documents.getByTestId("drop-target-zone");
    await expect(zone).toBeVisible();
    await expect(
      zone.getByRole("button", { name: "Upload document" })
    ).toBeVisible();

    // A dropped text PDF lists with its label, and what is stored under
    // its name is the PDF's embedded words.
    await dispatchDragEvents(
      zone,
      {
        name: PDF_NAME,
        mimeType: "application/pdf",
        buffer: Buffer.from(inventedTextPdf([[PDF_TEXT]])),
      },
      ["dragenter", "dragover", "drop"]
    );
    await expect(zone).toHaveAttribute("data-drag-over", "false");
    await expect(documents.getByText(PDF_NAME)).toBeVisible();
    // The dropped PDF's own row carries its tick label.
    const pdfRow = documents.locator("li").filter({ hasText: PDF_NAME });
    await expect(
      pdfRow.getByText("Use in this conversation", { exact: true })
    ).toBeVisible();

    const storedPdf = await creator.client.storage
      .from("builder-documents")
      .download(`${creator.userId}/playset-${playsetId}/${PDF_NAME}`);
    if (storedPdf.error || !storedPdf.data) {
      throw new Error(
        `e2e: stored dropped PDF unreadable: ${storedPdf.error?.message}`
      );
    }
    expect(await storedPdf.data.text()).toContain(PDF_TEXT);

    // A dropped file of a refused type shows the plain reason under the
    // control, is not listed, and stores nothing.
    await dispatchDragEvents(
      zone,
      {
        name: REFUSED_NAME,
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: Buffer.from("invented docx bytes"),
      },
      ["dragover", "drop"]
    );
    await expect(
      documents.getByText(
        "That file is a DOCX; pick a Markdown (.md), plain text (.txt), PDF (.pdf) or image (.png, .jpg, .jpeg, .webp) file"
      )
    ).toBeVisible();
    await expect(documents.getByText(REFUSED_NAME)).toHaveCount(0);
    const refusedStored = await creator.client.storage
      .from("builder-documents")
      .download(`${creator.userId}/playset-${playsetId}/${REFUSED_NAME}`);
    expect(refusedStored.error).not.toBeNull();
  });

  test("a builder with documents passes the layout check at phone and desktop sizes, Send as the main action", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    // On a phone (#776) the builder opens on the Conversation tab
    // with Send in view: the layout check runs there first, then
    // the Documents tab shows the documents.
    await signInAs(page, config, creator, `/playsets/${playsetId}/builder`);
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const send = page.getByRole("button", { name: "Send to builder" });
    await expect(send).toBeVisible();
    await layoutCheck(page, send);

    await page
      .getByRole("tab", { name: "Documents", exact: true })
      .click();
    const documents = page.getByRole("region", { name: "Documents" });
    await expect(documents.getByText(DOCUMENT_NAME)).toBeVisible();
    await expect(documents.getByText(PDF_NAME)).toBeVisible();

    await page.setViewportSize(DESKTOP);
    await expect(documents.getByText(PDF_NAME)).toBeVisible();
    await layoutCheck(page, send, { touchSize: false });
  });
});
