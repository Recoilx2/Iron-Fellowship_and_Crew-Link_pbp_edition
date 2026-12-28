import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  BUILDER_DOCUMENTS_BUCKET,
  MAX_BUILDER_DOCUMENT_BYTES,
  MAX_BUILDER_DOCUMENT_LABEL,
  builderDocumentPath,
  playsetBuilderDocumentPath,
  uploadBuilderDocument,
  uploadBuilderDocumentText,
  uploadPlaysetBuilderDocument,
  validateBuilderDocumentFile,
} from "api-calls/rulesets/builderDocuments";
import { isImageDocumentId } from "../../../supabase/functions/builder/protocol";
import { PDF_NO_TEXT_MESSAGE } from "api-calls/rulesets/pdfText";
import { getSupabaseClient } from "config/supabase.config";
import {
  inventedImageOnlyPdf,
  inventedTextPdf,
} from "api-calls/testing/inventedPdf";

vi.mock("config/supabase.config");

// Seam under test: the builder document client rules for picking a file
// (decision #308): Markdown, plain text and text PDFs, at most 10 MB,
// stored under the uploader's and ruleset's folder in the private bucket.
// Bucket access rules are covered by the storage live tests; here the
// storage client is the mocked boundary and the client-side reading of
// the file (including PDF text extraction) and its refusal messages are
// specified. What is stored is asserted from the uploaded blob itself.

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

interface StoredUpload {
  bucket: string;
  path: string;
  text: string;
  bytes: Uint8Array;
  contentType: string;
}

const storedUploads: StoredUpload[] = [];

beforeEach(() => {
  storedUploads.length = 0;
  mockedGetSupabaseClient.mockReturnValue({
    storage: {
      from: (bucket: string) => ({
        upload: async (
          path: string,
          blob: Blob,
          options?: { contentType?: string }
        ) => {
          storedUploads.push({
            bucket,
            path,
            text: await blob.text(),
            bytes: new Uint8Array(await blob.arrayBuffer()),
            contentType: options?.contentType ?? "",
          });
          return { error: null };
        },
      }),
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

function markdownFile(overrides: Partial<{ name: string; type: string }> = {}): File {
  return new File(["# Invented rules\n"], overrides.name ?? "invented-rules.md", {
    type: overrides.type ?? "text/markdown",
  });
}

function docxFile(): File {
  return new File(["not really a docx"], "house-rules.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

function oversizedFile(): File {
  const file = markdownFile({ name: "huge-rules.md" });
  Object.defineProperty(file, "size", { value: 11 * 1024 * 1024 });
  return file;
}

function pdfFile(
  bytes: Uint8Array,
  name = "invented-rules.pdf"
): File {
  return new File([bytes], name, { type: "application/pdf" });
}

// A real 1x1 PNG, invented for the tests (as in the e2e image specs).
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

function pngFile(overrides: Partial<{ name: string; type: string }> = {}): File {
  return new File([TINY_PNG], overrides.name ?? "harbour-map.png", {
    type: overrides.type ?? "image/png",
  });
}

function oversizedPngFile(): File {
  const file = pngFile({ name: "huge-map.png" });
  Object.defineProperty(file, "size", { value: 11 * 1024 * 1024 });
  return file;
}

const TEXT_PDF_WORDS =
  "When the lantern is lit, roll twice and mark the harbour in ink.";

describe("builder document paths", () => {
  it("names the builder-documents bucket", () => {
    expect(BUILDER_DOCUMENTS_BUCKET).toBe("builder-documents");
  });

  it("scopes a document to its uploader and ruleset", () => {
    expect(
      builderDocumentPath("user-1", "ruleset-1", "invented-rules.md")
    ).toBe("user-1/ruleset-1/invented-rules.md");
  });
});

describe("builder document file rules", () => {
  it("accepts Markdown, plain text and PDF files up to 10 MB", () => {
    expect(MAX_BUILDER_DOCUMENT_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_BUILDER_DOCUMENT_LABEL).toBe("10 MB");
    expect(validateBuilderDocumentFile(markdownFile())).toBeNull();
    expect(
      validateBuilderDocumentFile(
        new File(["plain words"], "notes.txt", { type: "text/plain" })
      )
    ).toBeNull();
    expect(
      validateBuilderDocumentFile(pdfFile(inventedTextPdf([[TEXT_PDF_WORDS]])))
    ).toBeNull();
    expect(
      validateBuilderDocumentFile(
        pdfFile(inventedTextPdf([[TEXT_PDF_WORDS]]), "INVENTED-RULES.PDF")
      )
    ).toBeNull();
    // Browsers disagree on a .md file's mime type, some reporting none at
    // all; the extension is what the GM picked, so it decides.
    expect(
      validateBuilderDocumentFile(markdownFile({ type: "" }))
    ).toBeNull();
    const atCap = markdownFile();
    Object.defineProperty(atCap, "size", {
      value: MAX_BUILDER_DOCUMENT_BYTES,
    });
    expect(validateBuilderDocumentFile(atCap)).toBeNull();
  });

  it("refuses a .docx with a message naming the accepted types", () => {
    expect(validateBuilderDocumentFile(docxFile())).toMatch(
      /Markdown \(\.md\), plain text \(\.txt\) or PDF \(\.pdf\)/
    );
  });

  it("refuses an 11 MB file with the 10 MB message", () => {
    expect(validateBuilderDocumentFile(oversizedFile())).toMatch(/10 MB/);
  });

  it("refuses both through the upload calls, before anything is stored", async () => {
    await expect(
      uploadBuilderDocument("user-1", "ruleset-1", docxFile())
    ).rejects.toThrow(/Markdown \(\.md\), plain text \(\.txt\) or PDF \(\.pdf\)/);
    await expect(
      uploadBuilderDocument("user-1", "ruleset-1", oversizedFile())
    ).rejects.toThrow(/10 MB/);
    await expect(
      uploadBuilderDocumentText(
        "user-1",
        "ruleset-1",
        "huge-rules.txt",
        "x".repeat(MAX_BUILDER_DOCUMENT_BYTES + 1)
      )
    ).rejects.toThrow(/10 MB/);
  });
});

describe("document and image files for the builder for a playset (#377)", () => {
  it("scopes a playset document to its uploader and playset folder", () => {
    expect(
      playsetBuilderDocumentPath("user-1", "playset-1", "harbour-map.png")
    ).toBe("user-1/playset-playset-1/harbour-map.png");
  });

  it("names PNG, JPEG and WebP files as images, and no documents", () => {
    expect(isImageDocumentId("harbour-map.png")).toBe(true);
    expect(isImageDocumentId("harbour-map.PNG")).toBe(true);
    expect(isImageDocumentId("harbour-map.jpg")).toBe(true);
    expect(isImageDocumentId("harbour-map.jpeg")).toBe(true);
    expect(isImageDocumentId("harbour-map.webp")).toBe(true);
    expect(isImageDocumentId("invented-rules.md")).toBe(false);
    expect(isImageDocumentId("invented-rules.pdf")).toBe(false);
    expect(isImageDocumentId("harbour-map.gif")).toBe(false);
  });

  it("accepts the image types for a playset, up to 10 MB", () => {
    const images = [
      pngFile(),
      pngFile({ name: "harbour-map.jpg", type: "image/jpeg" }),
      pngFile({ name: "harbour-map.jpeg", type: "image/jpeg" }),
      pngFile({ name: "harbour-map.webp", type: "image/webp" }),
      pngFile({ name: "HARBOUR-MAP.PNG" }),
    ];
    for (const image of images) {
      expect(
        validateBuilderDocumentFile(image, { allowImages: true })
      ).toBeNull();
    }
    // Documents still upload for a playset alongside its images.
    expect(
      validateBuilderDocumentFile(markdownFile(), { allowImages: true })
    ).toBeNull();
    const atCap = pngFile();
    Object.defineProperty(atCap, "size", {
      value: MAX_BUILDER_DOCUMENT_BYTES,
    });
    expect(
      validateBuilderDocumentFile(atCap, { allowImages: true })
    ).toBeNull();
  });

  it("keeps images out of the ruleset builder's document check", () => {
    expect(validateBuilderDocumentFile(pngFile())).toMatch(
      /Markdown \(\.md\), plain text \(\.txt\) or PDF \(\.pdf\)/
    );
  });

  it("refuses an 11 MB image and an unknown type for a playset, with messages", () => {
    expect(
      validateBuilderDocumentFile(oversizedPngFile(), { allowImages: true })
    ).toMatch(/10 MB/);
    expect(
      validateBuilderDocumentFile(
        new File(["GIF89a"], "harbour-map.gif", { type: "image/gif" }),
        { allowImages: true }
      )
    ).toMatch(/image \(\.png/);
    expect(
      validateBuilderDocumentFile(docxFile(), { allowImages: true })
    ).toMatch(/image \(\.png/);
  });

  it("stores a PNG's bytes under the playset's folder, and nothing when refused", async () => {
    const image = await uploadPlaysetBuilderDocument(
      "user-1",
      "playset-1",
      pngFile()
    );

    expect(image).toEqual({
      name: "harbour-map.png",
      path: "user-1/playset-playset-1/harbour-map.png",
      size: TINY_PNG.length,
    });
    expect(storedUploads).toHaveLength(1);
    expect(storedUploads[0].bucket).toBe(BUILDER_DOCUMENTS_BUCKET);
    expect(storedUploads[0].path).toBe(
      "user-1/playset-playset-1/harbour-map.png"
    );
    expect(storedUploads[0].bytes).toEqual(new Uint8Array(TINY_PNG));
    expect(storedUploads[0].contentType).toBe("image/png");

    storedUploads.length = 0;
    await expect(
      uploadPlaysetBuilderDocument("user-1", "playset-1", oversizedPngFile())
    ).rejects.toThrow(/10 MB/);
    await expect(
      uploadPlaysetBuilderDocument(
        "user-1",
        "playset-1",
        new File(["GIF89a"], "harbour-map.gif", { type: "image/gif" })
      )
    ).rejects.toThrow(/image \(\.png/);
    expect(storedUploads).toEqual([]);
  });

  it("stores a playset Markdown document's text under the playset's folder", async () => {
    const document = await uploadPlaysetBuilderDocument(
      "user-1",
      "playset-1",
      markdownFile()
    );

    expect(document).toEqual({
      name: "invented-rules.md",
      path: "user-1/playset-playset-1/invented-rules.md",
      size: new TextEncoder().encode("# Invented rules\n").length,
    });
    expect(storedUploads).toHaveLength(1);
    expect(storedUploads[0].text).toBe("# Invented rules\n");
    expect(storedUploads[0].contentType).toBe("text/plain");
  });
});

describe("builder PDF documents", () => {
  it("stores a text PDF's extracted words as the document text", async () => {
    const document = await uploadBuilderDocument(
      "user-1",
      "ruleset-1",
      pdfFile(inventedTextPdf([[TEXT_PDF_WORDS]]))
    );

    expect(document).toEqual({
      name: "invented-rules.pdf",
      path: "user-1/ruleset-1/invented-rules.pdf",
      size: TEXT_PDF_WORDS.length,
    });
    expect(storedUploads).toHaveLength(1);
    expect(storedUploads[0].bucket).toBe(BUILDER_DOCUMENTS_BUCKET);
    expect(storedUploads[0].path).toBe("user-1/ruleset-1/invented-rules.pdf");
    expect(storedUploads[0].text).toContain(TEXT_PDF_WORDS);
  });

  it("refuses an image-only PDF and stores nothing", async () => {
    await expect(
      uploadBuilderDocument(
        "user-1",
        "ruleset-1",
        pdfFile(inventedImageOnlyPdf(), "scanned-rules.pdf")
      )
    ).rejects.toThrow(PDF_NO_TEXT_MESSAGE);

    expect(storedUploads).toEqual([]);
  });
});
