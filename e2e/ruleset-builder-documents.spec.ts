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
 * The GM uploads a Markdown document to the builder (spec #248, ticket
 * #324): picking an invented Markdown rules file on the builder page
 * lists it with its size, it is still listed after a reload (the listing
 * comes from storage, not page state), its stored text is the file's
 * words, and deleting it from the page removes it for good.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const RULES_TEXT = "# Invented rules\n\nWhen the lantern is lit, roll twice.\n";
const DOCUMENT_NAME = "invented-rules.md";

test.describe("builder document upload", () => {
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
        .remove([`${gm.userId}/${copyId}/${DOCUMENT_NAME}`])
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

  test("uploads a Markdown rules file, sees it after a reload, and deletes it", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Copy Starforged" }).click();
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
  });
});
