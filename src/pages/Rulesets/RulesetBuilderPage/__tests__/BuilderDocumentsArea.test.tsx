/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listBuilderDocuments = vi.hoisted(() => vi.fn());
const uploadBuilderDocument = vi.hoisted(() => vi.fn());
const listPlaysetBuilderDocuments = vi.hoisted(() => vi.fn());
const uploadPlaysetBuilderDocument = vi.hoisted(() => vi.fn());
const removeBuilderDocument = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());
const getBuilderDocumentImageUrl = vi.hoisted(() => vi.fn());

// The storage calls are the boundary this suite mocks; the file rules
// (types, cap, messages) stay the real client's, as page tests keep the
// real file parsing beside mocked saves.
vi.mock("api-calls/rulesets/builderDocuments", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/rulesets/builderDocuments")>();
  return {
    ...actual,
    listBuilderDocuments,
    uploadBuilderDocument,
    listPlaysetBuilderDocuments,
    uploadPlaysetBuilderDocument,
    removeBuilderDocument,
    getBuilderDocumentImageUrl,
  };
});
vi.mock("functions/errorReference", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("functions/errorReference")>();
  return { ...actual, logError };
});

import { PDF_NO_TEXT_MESSAGE } from "api-calls/rulesets/pdfText";
import { BuilderDocumentsArea } from "../BuilderDocumentsArea";

const theme = createTheme();

const RULES_MD = {
  name: "invented-rules.md",
  path: "user-1/ruleset-1/invented-rules.md",
  size: 2048,
};

const PLAYSET_MD = {
  name: "invented-adventure.md",
  path: "user-1/playset-playset-1/invented-adventure.md",
  size: 1024,
};

const PLAYSET_MAP_PNG = {
  name: "harbour-map.png",
  path: "user-1/playset-playset-1/harbour-map.png",
  size: 2048,
};

describe("BuilderDocumentsArea", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function flush() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function renderArea(
    selection: {
      selectedDocumentIds?: string[];
      onSelectedDocumentIdsChange?: (ids: string[]) => void;
    } = {}
  ) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <BuilderDocumentsArea
            uid={"user-1"}
            rulesetId={"ruleset-1"}
            selectedDocumentIds={selection.selectedDocumentIds ?? []}
            onSelectedDocumentIdsChange={
              selection.onSelectedDocumentIdsChange ?? (() => undefined)
            }
          />
        </ThemeProvider>
      );
    });
    await flush();
    return container;
  }

  async function renderPlaysetArea(
    selection: {
      selectedDocumentIds?: string[];
      onSelectedDocumentIdsChange?: (ids: string[]) => void;
    } = {}
  ) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <BuilderDocumentsArea
            uid={"user-1"}
            playsetId={"playset-1"}
            selectedDocumentIds={selection.selectedDocumentIds ?? []}
            onSelectedDocumentIdsChange={
              selection.onSelectedDocumentIdsChange ?? (() => undefined)
            }
          />
        </ThemeProvider>
      );
    });
    await flush();
    return container;
  }

  function tickCheckbox(
    view: HTMLElement,
    ariaLabel: string
  ): HTMLInputElement {
    const found = Array.from(view.querySelectorAll("input")).find(
      (candidate) => candidate.getAttribute("aria-label") === ariaLabel
    );
    if (!found) {
      throw new Error(`no checkbox labelled ${ariaLabel}`);
    }
    return found as HTMLInputElement;
  }

  async function pickFile(view: HTMLElement, file: File) {
    const input = view.querySelector(
      'input[aria-label="Upload document file"]'
    ) as HTMLInputElement | null;
    if (!input) {
      throw new Error("no document file picker");
    }
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
  }

  function dropZone(view: HTMLElement): HTMLElement {
    const found = view.querySelector('[data-testid="drop-target-zone"]');
    if (!found) {
      throw new Error("no drop target zone");
    }
    return found as HTMLElement;
  }

  async function dropFile(view: HTMLElement, file: File) {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [file] },
    });
    act(() => {
      dropZone(view).dispatchEvent(event);
    });
    await flush();
  }

  function button(view: HTMLElement, ariaLabel: string): HTMLButtonElement {
    const found = Array.from(view.querySelectorAll("button")).find(
      (candidate) => candidate.getAttribute("aria-label") === ariaLabel
    );
    if (!found) {
      throw new Error(`no button labelled ${ariaLabel}`);
    }
    return found;
  }

  it("lists the ruleset's documents with their sizes", async () => {
    listBuilderDocuments.mockResolvedValue([
      RULES_MD,
      {
        name: "notes.txt",
        path: "user-1/ruleset-1/notes.txt",
        size: 12,
      },
    ]);

    const view = await renderArea();

    expect(listBuilderDocuments).toHaveBeenCalledWith("user-1", "ruleset-1");
    expect(view.textContent).toContain("invented-rules.md");
    expect(view.textContent).toContain("2 KB");
    expect(view.textContent).toContain("notes.txt");
    expect(view.textContent).toContain("12 B");
  });

  it("uploads a Markdown file and lists it from the refreshed listing", async () => {
    listBuilderDocuments
      .mockResolvedValueOnce([])
      .mockResolvedValue([RULES_MD]);
    uploadBuilderDocument.mockResolvedValue(RULES_MD);

    const view = await renderArea();
    const file = new File(["# Invented rules\n"], "invented-rules.md", {
      type: "text/markdown",
    });
    await pickFile(view, file);

    expect(uploadBuilderDocument).toHaveBeenCalledWith(
      "user-1",
      "ruleset-1",
      file
    );
    expect(view.textContent).toContain("invented-rules.md");
    expect(view.textContent).toContain("2 KB");
  });

  it("refuses a .docx and an oversized file with their messages, storing nothing", async () => {
    listBuilderDocuments.mockResolvedValue([]);
    uploadBuilderDocument.mockResolvedValue(RULES_MD);

    const view = await renderArea();

    await pickFile(
      view,
      new File(["word"], "house-rules.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      })
    );
    expect(view.textContent).toContain(
      "Documents must be Markdown (.md), plain text (.txt) or PDF (.pdf) files."
    );
    expect(uploadBuilderDocument).not.toHaveBeenCalled();

    const huge = new File(["# Huge\n"], "huge-rules.md", {
      type: "text/markdown",
    });
    Object.defineProperty(huge, "size", { value: 11 * 1024 * 1024 });
    await pickFile(view, huge);
    expect(view.textContent).toContain(
      "Document is too large. The maximum size is 10 MB."
    );
    expect(uploadBuilderDocument).not.toHaveBeenCalled();
  });

  it("shows the scanned-PDF refusal for a PDF with no text to read", async () => {
    listBuilderDocuments.mockResolvedValue([]);
    uploadBuilderDocument.mockRejectedValue(new Error(PDF_NO_TEXT_MESSAGE));

    const view = await renderArea();
    await pickFile(
      view,
      new File(["%PDF invented scanned bytes"], "scanned-rules.pdf", {
        type: "application/pdf",
      })
    );

    expect(view.textContent).toContain(PDF_NO_TEXT_MESSAGE);
    expect(view.textContent).not.toContain("Error uploading document.");
    expect(logError).not.toHaveBeenCalled();
  });

  it("keeps other upload failures generic", async () => {
    listBuilderDocuments.mockResolvedValue([]);
    uploadBuilderDocument.mockRejectedValue(new Error("storage exploded"));

    const view = await renderArea();
    await pickFile(
      view,
      new File(["%PDF invented text bytes"], "invented-rules.pdf", {
        type: "application/pdf",
      })
    );

    expect(view.textContent).toContain("Error uploading document.");
    expect(view.textContent).not.toContain("storage exploded");
    expect(logError).toHaveBeenCalledWith(
      "BuilderDocumentsArea",
      expect.any(Error)
    );
  });

  it("offers PDF files in the picker", async () => {
    listBuilderDocuments.mockResolvedValue([]);

    const view = await renderArea();
    const input = view.querySelector(
      'input[aria-label="Upload document file"]'
    );

    expect(input?.getAttribute("accept")).toContain(".pdf");
    expect(input?.getAttribute("accept")).toContain("application/pdf");
  });

  it("deletes a document and shows the refreshed listing without it", async () => {
    listBuilderDocuments
      .mockResolvedValueOnce([RULES_MD])
      .mockResolvedValue([]);
    removeBuilderDocument.mockResolvedValue(undefined);

    const view = await renderArea();
    act(() => {
      button(view, "Delete invented-rules.md").click();
    });
    await flush();

    expect(removeBuilderDocument).toHaveBeenCalledWith(RULES_MD.path);
    expect(view.textContent).not.toContain("invented-rules.md");
  });

  it("ticks a document for the conversation and unticks it (#326)", async () => {
    listBuilderDocuments.mockResolvedValue([RULES_MD]);
    const onSelectedDocumentIdsChange = vi.fn();

    const view = await renderArea({
      selectedDocumentIds: [],
      onSelectedDocumentIdsChange,
    });

    const box = tickCheckbox(view, "Use in this conversation: invented-rules.md");
    expect(box.checked).toBe(false);
    act(() => {
      box.click();
    });
    await flush();

    expect(onSelectedDocumentIdsChange).toHaveBeenCalledWith([RULES_MD.path]);
  });

  it("shows the visible tick label beside each tick, and ticking by that label works (#773)", async () => {
    listBuilderDocuments.mockResolvedValue([RULES_MD]);
    const onSelectedDocumentIdsChange = vi.fn();

    const view = await renderArea({
      selectedDocumentIds: [],
      onSelectedDocumentIdsChange,
    });

    const label = Array.from(view.querySelectorAll("label")).find(
      (entry) => entry.textContent?.trim() === "Use in this conversation"
    );
    if (!label) {
      throw new Error("no visible tick label");
    }
    // The label sits beside the tick in the document's row.
    expect(label.closest("li")?.textContent).toContain("invented-rules.md");
    act(() => {
      label.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(onSelectedDocumentIdsChange).toHaveBeenCalledWith([RULES_MD.path]);
  });

  it("uploads a dropped PDF down the same path as a picked file (#773)", async () => {
    listBuilderDocuments
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        {
          name: "harbour-notes.pdf",
          path: "user-1/ruleset-1/harbour-notes.pdf",
          size: 2048,
        },
      ]);
    uploadBuilderDocument.mockResolvedValue(RULES_MD);

    const view = await renderArea();
    const file = new File(["%PDF invented text bytes"], "harbour-notes.pdf", {
      type: "application/pdf",
    });
    await dropFile(view, file);

    expect(uploadBuilderDocument).toHaveBeenCalledWith(
      "user-1",
      "ruleset-1",
      file
    );
    expect(view.textContent).toContain("harbour-notes.pdf");
  });

  it("refuses a dropped file of a refused type in plain words, uploading nothing (#773)", async () => {
    listBuilderDocuments.mockResolvedValue([]);

    const view = await renderArea();
    await dropFile(
      view,
      new File(["word"], "house-rules.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      })
    );

    expect(view.textContent).toContain(
      "That file is a DOCX; pick a Markdown (.md), plain text (.txt) or PDF (.pdf) file"
    );
    expect(uploadBuilderDocument).not.toHaveBeenCalled();
  });

  it("refuses a dropped document over the size limit in plain words, uploading nothing (#773)", async () => {
    listBuilderDocuments.mockResolvedValue([]);

    const view = await renderArea();
    const huge = new File(["%PDF invented text bytes"], "huge-notes.pdf", {
      type: "application/pdf",
    });
    Object.defineProperty(huge, "size", { value: 11 * 1024 * 1024 });
    await dropFile(view, huge);

    expect(view.textContent).toContain(
      "That document is 11 MB; the limit is 10 MB"
    );
    expect(uploadBuilderDocument).not.toHaveBeenCalled();
  });

  it("still opens the file picker on click and on Enter on the Upload document button (#773)", async () => {
    listBuilderDocuments.mockResolvedValue([]);

    const view = await renderArea();
    const uploadButton = button(view, "Upload document");
    expect(dropZone(view).contains(uploadButton)).toBe(true);
    const clickSpy = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => {});
    // Clicking the button itself and pressing Enter with it focused
    // each open the picker once: the events bubble to the drop target,
    // whose Enter handler keeps the button's own activation from also
    // firing.
    act(() => {
      uploadButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    act(() => {
      uploadButton.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });

    expect(clickSpy).toHaveBeenCalledTimes(2);
    // Restore the real click: clearAllMocks does not restore spies, and
    // later tests click checkbox inputs.
    clickSpy.mockRestore();
  });

  it("starts no second upload and opens no picker while an upload is under way (#773)", async () => {
    listBuilderDocuments.mockResolvedValue([]);
    uploadBuilderDocument.mockImplementation(
      () => new Promise(() => undefined)
    );

    const view = await renderArea();
    await pickFile(
      view,
      new File(["# Invented rules\n"], "invented-rules.md", {
        type: "text/markdown",
      })
    );
    expect(uploadBuilderDocument).toHaveBeenCalledTimes(1);

    await dropFile(
      view,
      new File(["%PDF invented text bytes"], "harbour-notes.pdf", {
        type: "application/pdf",
      })
    );
    expect(uploadBuilderDocument).toHaveBeenCalledTimes(1);

    const clickSpy = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => {});
    act(() => {
      dropZone(view).dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(clickSpy).not.toHaveBeenCalled();
    clickSpy.mockRestore();
  });

  it("shows a ticked document as ticked", async () => {
    listBuilderDocuments.mockResolvedValue([RULES_MD]);

    const view = await renderArea({
      selectedDocumentIds: [RULES_MD.path],
      onSelectedDocumentIdsChange: () => undefined,
    });

    const box = tickCheckbox(view, "Use in this conversation: invented-rules.md");
    expect(box.checked).toBe(true);
  });

  it("unticks a ticked document when its box is unchecked", async () => {
    listBuilderDocuments.mockResolvedValue([RULES_MD]);
    const onSelectedDocumentIdsChange = vi.fn();

    const view = await renderArea({
      selectedDocumentIds: [RULES_MD.path],
      onSelectedDocumentIdsChange,
    });

    act(() => {
      tickCheckbox(view, "Use in this conversation: invented-rules.md").click();
    });
    await flush();

    expect(onSelectedDocumentIdsChange).toHaveBeenCalledWith([]);
  });

  it("unticks a document when it is deleted", async () => {
    listBuilderDocuments
      .mockResolvedValueOnce([RULES_MD])
      .mockResolvedValue([]);
    removeBuilderDocument.mockResolvedValue(undefined);
    const onSelectedDocumentIdsChange = vi.fn();

    const view = await renderArea({
      selectedDocumentIds: [RULES_MD.path],
      onSelectedDocumentIdsChange,
    });
    act(() => {
      button(view, "Delete invented-rules.md").click();
    });
    await flush();

    expect(removeBuilderDocument).toHaveBeenCalledWith(RULES_MD.path);
    expect(onSelectedDocumentIdsChange).toHaveBeenCalledWith([]);
  });

  it("lists a ruleset file with an image name without a thumbnail (#377)", async () => {
    listBuilderDocuments.mockResolvedValue([
      {
        name: "stray-map.png",
        path: "user-1/ruleset-1/stray-map.png",
        size: 2048,
      },
    ]);

    const view = await renderArea();

    expect(view.textContent).toContain("stray-map.png");
    expect(getBuilderDocumentImageUrl).not.toHaveBeenCalled();
    expect(view.querySelectorAll("img")).toHaveLength(0);
  });

  it("shows the error state when the listing fails", async () => {
    listBuilderDocuments.mockRejectedValue(new Error("storage down"));

    const view = await renderArea();

    expect(view.textContent).toContain("Error loading documents.");
  });

  it("for a playset, lists its documents and images, the image with a thumbnail (#377)", async () => {
    listPlaysetBuilderDocuments.mockResolvedValue([
      PLAYSET_MD,
      PLAYSET_MAP_PNG,
    ]);
    getBuilderDocumentImageUrl.mockResolvedValue("blob:harbour-map");

    const onSelectedDocumentIdsChange = vi.fn();
    const view = await renderPlaysetArea({ onSelectedDocumentIdsChange });

    expect(listPlaysetBuilderDocuments).toHaveBeenCalledWith(
      "user-1",
      "playset-1"
    );
    expect(view.textContent).toContain("invented-adventure.md");
    expect(view.textContent).toContain("harbour-map.png");
    expect(getBuilderDocumentImageUrl).toHaveBeenCalledWith(
      PLAYSET_MAP_PNG.path
    );
    const thumbnail = Array.from(view.querySelectorAll("img")).find(
      (candidate) => candidate.getAttribute("alt") === "harbour-map.png"
    );
    expect(thumbnail?.getAttribute("src")).toBe("blob:harbour-map");

    // Ticking the image offers it like a document.
    act(() => {
      tickCheckbox(view, "Use in this conversation: harbour-map.png").click();
    });
    await flush();
    expect(onSelectedDocumentIdsChange).toHaveBeenCalledWith([
      PLAYSET_MAP_PNG.path,
    ]);
  });

  it("for a playset, uploads a Markdown document and a PNG through the playset calls", async () => {
    listPlaysetBuilderDocuments
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([PLAYSET_MD])
      .mockResolvedValue([PLAYSET_MD, PLAYSET_MAP_PNG]);
    uploadPlaysetBuilderDocument.mockResolvedValue(PLAYSET_MD);
    getBuilderDocumentImageUrl.mockResolvedValue("blob:harbour-map");

    const view = await renderPlaysetArea();

    const markdown = new File(["# Invented adventure\n"], "invented-adventure.md", {
      type: "text/markdown",
    });
    await pickFile(view, markdown);
    expect(uploadPlaysetBuilderDocument).toHaveBeenCalledWith(
      "user-1",
      "playset-1",
      markdown
    );
    expect(view.textContent).toContain("invented-adventure.md");

    const png = new File(["invented png bytes"], "harbour-map.png", {
      type: "image/png",
    });
    await pickFile(view, png);
    expect(uploadPlaysetBuilderDocument).toHaveBeenCalledWith(
      "user-1",
      "playset-1",
      png
    );
    expect(view.textContent).toContain("harbour-map.png");
  });

  it("for a playset, offers images in the picker and deletes an image (#377)", async () => {
    listPlaysetBuilderDocuments
      .mockResolvedValueOnce([PLAYSET_MAP_PNG])
      .mockResolvedValue([]);
    getBuilderDocumentImageUrl.mockResolvedValue("blob:harbour-map");
    removeBuilderDocument.mockResolvedValue(undefined);

    const view = await renderPlaysetArea();
    const input = view.querySelector(
      'input[aria-label="Upload document file"]'
    );
    expect(input?.getAttribute("accept")).toContain(".png");
    expect(input?.getAttribute("accept")).toContain("image/png");
    expect(input?.getAttribute("accept")).toContain(".webp");

    act(() => {
      button(view, "Delete harbour-map.png").click();
    });
    await flush();

    expect(removeBuilderDocument).toHaveBeenCalledWith(PLAYSET_MAP_PNG.path);
    expect(view.textContent).not.toContain("harbour-map.png");
  });

  it("for a playset, refuses an oversized image and an unknown type with their messages, storing nothing (#377)", async () => {
    listPlaysetBuilderDocuments.mockResolvedValue([]);

    const view = await renderPlaysetArea();

    const huge = new File(["invented png bytes"], "huge-map.png", {
      type: "image/png",
    });
    Object.defineProperty(huge, "size", { value: 11 * 1024 * 1024 });
    await pickFile(view, huge);
    expect(view.textContent).toContain(
      "Document is too large. The maximum size is 10 MB."
    );
    expect(uploadPlaysetBuilderDocument).not.toHaveBeenCalled();

    await pickFile(
      view,
      new File(["GIF89a"], "harbour-map.gif", { type: "image/gif" })
    );
    expect(view.textContent).toContain(
      "Documents must be Markdown (.md), plain text (.txt), PDF (.pdf) or image (.png, .jpg, .jpeg, .webp) files."
    );
    expect(uploadPlaysetBuilderDocument).not.toHaveBeenCalled();
  });
});
