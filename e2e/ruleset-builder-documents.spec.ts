import { test, expect } from "./test";
import {
  inventedImageOnlyPdf,
  inventedTextPdf,
} from "../src/api-calls/testing/inventedPdf";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { copyRulesetKeepingName } from "./rulesetCopyHelper";

/**
 * The GM uploads documents to the builder (spec #248, tickets #324 and
 * #325): picking an invented Markdown or plain-text rules file on the
 * builder page lists it with its size, it is still listed after a
 * reload (the listing comes from storage, not page state), its stored
 * text is the file's words, and deleting it from the page removes it
 * for good. A text PDF uploads the same way, its stored text being the
 * PDF's embedded words;
 * an image-only (scanned) PDF is refused with the no-text message and
 * stores nothing. The PDFs are generated in the test (inventedPdf) and
 * contain invented text only.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const RULES_TEXT = "# Invented rules\n\nWhen the lantern is lit, roll twice.\n";
const DOCUMENT_NAME = "invented-rules.md";
const PLAIN_TEXT = "Invented rules\n\nWhen the lantern is lit, roll twice.\n";
const PLAIN_DOCUMENT_NAME = "invented-rules.txt";
const PDF_TEXT =
  "When the lantern is lit, roll twice and mark the harbour in ink.";
const PDF_NAME = "invented-rules.pdf";
const SCANNED_PDF_NAME = "scanned-rules.pdf";
const SCANNED_PDF_MESSAGE =
  "This PDF has no text to read (scanned pages aren't supported)";

test.describe("builder document upload", () => {
  // Opening the builder loads its model list, which the pristine stack
  // answers 503 (no model server is configured there); the browser logs
  // the failed resource while the document upload under test passes.
  // Declared here, for this spec only (#986).
  test.use({
    allowedConsoleStatuses: {
      statuses: [
        {
          status: 503,
          reason:
            "opening the builder loads its model list, which the pristine stack answers 503 (no model server is configured there); the browser logs the failed resource while the document upload under test passes",
        },
      ],
    },
  });
  let config: StackConfig;
  let gm: E2EPerson;
  let copyId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    // The copy's name is fixed by the spec, so a stale copy from an
    // interrupted earlier run would duplicate its heading on this
    // stack: clear every row under that name first (this stack is
    // dedicated to these tests, and the builder spec clears its own).
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    gm = await createPerson(config, "e2e-ruleset-builder-documents");
  });

  test.afterAll(async () => {
    if (copyId) {
      await adminClient(config)
        .storage.from("builder-documents")
        .remove([
          `${gm.userId}/${copyId}/${DOCUMENT_NAME}`,
          `${gm.userId}/${copyId}/${PLAIN_DOCUMENT_NAME}`,
          `${gm.userId}/${copyId}/${PDF_NAME}`,
          `${gm.userId}/${copyId}/${SCANNED_PDF_NAME}`,
        ])
        .catch(() => {});
      await adminClient(config).from("rulesets").delete().eq("id", copyId);
    }
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("uploads Markdown and plain-text rules files and PDFs, sees them after a reload, and deletes them", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    await copyRulesetKeepingName(page, "Starforged");
    await expect(
      page
        .getByRole("heading", { name: "Copy of Starforged", exact: true })
        .first()
    ).toBeVisible();

    const { data: copies, error } = await gm.client
      .from("rulesets")
      .select("id")
      .eq("name", "Copy of Starforged")
      .eq("creator", gm.userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !copies || copies.length === 0) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    copyId = (copies[0] as { id: string }).id;
    const documentPath = `${gm.userId}/${copyId}/${DOCUMENT_NAME}`;

    await page
      .getByRole("link", { name: "Open builder for Copy of Starforged" })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/rulesets/${copyId}/builder$`));
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();

    // The GM picks the invented Markdown file; it lists with its size.
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: DOCUMENT_NAME,
      mimeType: "text/markdown",
      buffer: Buffer.from(RULES_TEXT),
    });
    await expect(page.getByText(DOCUMENT_NAME)).toBeVisible();
    await expect(
      page.getByText(`${Buffer.byteLength(RULES_TEXT)} B`)
    ).toBeVisible();

    // What is stored is the file's text, readable by its uploader.
    const stored = await gm.client.storage
      .from("builder-documents")
      .download(documentPath);
    if (stored.error || !stored.data) {
      throw new Error(
        `e2e: stored document unreadable: ${stored.error?.message}`
      );
    }
    expect(await stored.data.text()).toBe(RULES_TEXT);

    // After a reload the listing reads storage again and still shows it.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await expect(page.getByText(DOCUMENT_NAME)).toBeVisible();

    // Deleting it from the page removes it from the listing (the
    // refreshed listing, not just the row) and from storage.
    await page
      .getByRole("button", { name: `Delete ${DOCUMENT_NAME}` })
      .click();
    await expect(page.getByText(DOCUMENT_NAME)).toHaveCount(0);
    const gone = await gm.client.storage
      .from("builder-documents")
      .download(documentPath);
    expect(gone.error).not.toBeNull();

    // A plain-text file uploads the same way (#591): it lists with its
    // size, what is stored is the file's words, it is still listed
    // after a reload, and deleting it removes it for good.
    const plainPath = `${gm.userId}/${copyId}/${PLAIN_DOCUMENT_NAME}`;
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: PLAIN_DOCUMENT_NAME,
      mimeType: "text/plain",
      buffer: Buffer.from(PLAIN_TEXT),
    });
    await expect(page.getByText(PLAIN_DOCUMENT_NAME)).toBeVisible();
    await expect(
      page.getByText(`${Buffer.byteLength(PLAIN_TEXT)} B`)
    ).toBeVisible();

    const storedPlain = await gm.client.storage
      .from("builder-documents")
      .download(plainPath);
    if (storedPlain.error || !storedPlain.data) {
      throw new Error(
        `e2e: stored plain-text document unreadable: ${storedPlain.error?.message}`
      );
    }
    expect(await storedPlain.data.text()).toBe(PLAIN_TEXT);

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await expect(page.getByText(PLAIN_DOCUMENT_NAME)).toBeVisible();

    await page
      .getByRole("button", { name: `Delete ${PLAIN_DOCUMENT_NAME}` })
      .click();
    await expect(page.getByText(PLAIN_DOCUMENT_NAME)).toHaveCount(0);
    const plainGone = await gm.client.storage
      .from("builder-documents")
      .download(plainPath);
    expect(plainGone.error).not.toBeNull();

    // A text PDF uploads as its embedded words: the picker takes the
    // generated invented PDF, it lists with the stored text's size, and
    // what is stored under its name is the extracted text.
    const pdfPath = `${gm.userId}/${copyId}/${PDF_NAME}`;
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: PDF_NAME,
      mimeType: "application/pdf",
      buffer: Buffer.from(inventedTextPdf([[PDF_TEXT]])),
    });
    await expect(page.getByText(PDF_NAME)).toBeVisible();
    await expect(page.getByText(`${Buffer.byteLength(PDF_TEXT)} B`)).toBeVisible();

    const storedPdf = await gm.client.storage
      .from("builder-documents")
      .download(pdfPath);
    if (storedPdf.error || !storedPdf.data) {
      throw new Error(
        `e2e: stored PDF text unreadable: ${storedPdf.error?.message}`
      );
    }
    expect(await storedPdf.data.text()).toContain(PDF_TEXT);

    // After a reload the listing still shows the PDF document.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await expect(page.getByText(PDF_NAME)).toBeVisible();

    // An image-only PDF is refused with the no-text message, is not
    // listed, and stores nothing.
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: SCANNED_PDF_NAME,
      mimeType: "application/pdf",
      buffer: Buffer.from(inventedImageOnlyPdf()),
    });
    await expect(page.getByText(SCANNED_PDF_MESSAGE)).toBeVisible();
    await expect(page.getByText(SCANNED_PDF_NAME)).toHaveCount(0);
    const scannedStored = await gm.client.storage
      .from("builder-documents")
      .download(`${gm.userId}/${copyId}/${SCANNED_PDF_NAME}`);
    expect(scannedStored.error).not.toBeNull();

    // Deleting the PDF document from the page removes it for good, like
    // the Markdown document above.
    await page
      .getByRole("button", { name: `Delete ${PDF_NAME}` })
      .click();
    await expect(page.getByText(PDF_NAME)).toHaveCount(0);
    const pdfGone = await gm.client.storage
      .from("builder-documents")
      .download(pdfPath);
    expect(pdfGone.error).not.toBeNull();
  });
});
