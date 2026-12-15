import { describe, expect, it } from "vitest";

import {
  BUILDER_DOCUMENTS_BUCKET,
  MAX_BUILDER_DOCUMENT_BYTES,
  MAX_BUILDER_DOCUMENT_LABEL,
  builderDocumentPath,
  uploadBuilderDocument,
  uploadBuilderDocumentText,
  validateBuilderDocumentFile,
} from "api-calls/rulesets/builderDocuments";

// Seam under test: the builder document client rules for picking a file
// (decision #308): Markdown and plain text only, at most 10 MB of text,
// stored under the uploader's and ruleset's folder in the private bucket.
// Bucket access rules are covered by the storage live tests; here only the
// client-side reading of the file and its refusal messages are specified.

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
  it("accepts Markdown and plain text files up to 10 MB", () => {
    expect(MAX_BUILDER_DOCUMENT_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_BUILDER_DOCUMENT_LABEL).toBe("10 MB");
    expect(validateBuilderDocumentFile(markdownFile())).toBeNull();
    expect(
      validateBuilderDocumentFile(
        new File(["plain words"], "notes.txt", { type: "text/plain" })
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
      /Markdown \(\.md\) or plain text \(\.txt\)/
    );
  });

  it("refuses an 11 MB file with the 10 MB message", () => {
    expect(validateBuilderDocumentFile(oversizedFile())).toMatch(/10 MB/);
  });

  it("refuses both through the upload calls, before anything is stored", async () => {
    await expect(
      uploadBuilderDocument("user-1", "ruleset-1", docxFile())
    ).rejects.toThrow(/Markdown \(\.md\) or plain text \(\.txt\)/);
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
