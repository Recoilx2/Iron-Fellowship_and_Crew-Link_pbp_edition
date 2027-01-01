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
 * The GM uploads documents and images to the builder for a playset
 * (spec #250, ticket #377): picking an invented Markdown file and a
 * PNG map image on the builder for a playset lists both -- the image
 * with a thumbnail -- ticking the image offers it like a document,
 * both are still listed after a reload (the listing comes from
 * storage), the stored bytes are the picked files' own, and deleting
 * the image from the page removes it for good. Both files store under
 * the playset's folder in the builder-documents bucket.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const ADVENTURE_TEXT =
  "# Invented adventure\n\nWhen the lantern is lit, roll twice.\n";
const DOCUMENT_NAME = "invented-adventure.md";
const IMAGE_NAME = "harbour-map.png";

// A real 1x1 PNG: small enough to inline, real enough to upload.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

test.describe("document and image upload to the builder for a playset", () => {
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
  let creator: E2EPerson;
  let playsetId = "";
  const playsetName = `E2E Playset Builder Documents ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-builder-documents");

    // The playset arrives through the API as its creator, as the
    // builder or import would insert it (later tickets).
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
  });

  test.afterAll(async () => {
    if (playsetId) {
      await adminClient(config)
        .storage.from("builder-documents")
        .remove([
          `${creator.userId}/playset-${playsetId}/${DOCUMENT_NAME}`,
          `${creator.userId}/playset-${playsetId}/${IMAGE_NAME}`,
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

  test("uploads a Markdown document and a PNG to the builder for a playset, lists both, and deletes the image", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}/builder`);
    await expect(page).toHaveURL(new RegExp(`/(playsets|adventures)/${playsetId}/builder$`));
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await expect(page.getByText(playsetName).first()).toBeVisible();

    const documentPath = `${creator.userId}/playset-${playsetId}/${DOCUMENT_NAME}`;
    const imagePath = `${creator.userId}/playset-${playsetId}/${IMAGE_NAME}`;

    // The creator picks the invented Markdown file; it lists with its
    // size, and what is stored is the file's text.
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: DOCUMENT_NAME,
      mimeType: "text/markdown",
      buffer: Buffer.from(ADVENTURE_TEXT),
    });
    await expect(page.getByText(DOCUMENT_NAME)).toBeVisible();
    await expect(
      page.getByText(`${Buffer.byteLength(ADVENTURE_TEXT)} B`)
    ).toBeVisible();

    const stored = await creator.client.storage
      .from("builder-documents")
      .download(documentPath);
    if (stored.error || !stored.data) {
      throw new Error(
        `e2e: stored document unreadable: ${stored.error?.message}`
      );
    }
    expect(await stored.data.text()).toBe(ADVENTURE_TEXT);

    // The creator picks the invented PNG map image; it lists with its
    // size and a thumbnail, and what is stored is the image's bytes.
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: IMAGE_NAME,
      mimeType: "image/png",
      buffer: TINY_PNG,
    });
    await expect(page.getByText(IMAGE_NAME)).toBeVisible();
    await expect(page.getByText(`${TINY_PNG.length} B`)).toBeVisible();
    await expect(
      page.getByRole("img", { name: IMAGE_NAME })
    ).toBeVisible();

    const storedImage = await creator.client.storage
      .from("builder-documents")
      .download(imagePath);
    if (storedImage.error || !storedImage.data) {
      throw new Error(
        `e2e: stored image unreadable: ${storedImage.error?.message}`
      );
    }
    expect(new Uint8Array(await storedImage.data.arrayBuffer())).toEqual(
      new Uint8Array(TINY_PNG)
    );

    // The image can be ticked like a document.
    const tick = page.getByRole("checkbox", {
      name: `Use in this conversation: ${IMAGE_NAME}`,
    });
    await tick.check();
    await expect(tick).toBeChecked();

    // After a reload the listing reads storage again and still shows
    // both files, the image with its thumbnail.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await expect(page.getByText(DOCUMENT_NAME)).toBeVisible();
    await expect(page.getByText(IMAGE_NAME)).toBeVisible();
    await expect(
      page.getByRole("img", { name: IMAGE_NAME })
    ).toBeVisible();

    // Deleting the image from the page removes it from the listing (the
    // refreshed listing, not just the row) and from storage; the
    // document remains.
    await page.getByRole("button", { name: `Delete ${IMAGE_NAME}` }).click();
    await expect(page.getByText(IMAGE_NAME)).toHaveCount(0);
    await expect(page.getByRole("img", { name: IMAGE_NAME })).toHaveCount(0);
    const gone = await creator.client.storage
      .from("builder-documents")
      .download(imagePath);
    expect(gone.error).not.toBeNull();
    await expect(page.getByText(DOCUMENT_NAME)).toBeVisible();
  });
});
