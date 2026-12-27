/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider } from "@mui/material";
import { getTheme } from "providers/ThemeProvider/themes";
import { ThemeType, Themes } from "providers/ThemeProvider/themes/theme.types";
import {
  DropTarget,
} from "../DropTarget";
import {
  fileMatchesAccept,
  fileTypeDisplayName,
} from "../dropTargetUtils";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = getTheme(Themes.Sunset, ThemeType.Light);

function makeFile(
  name: string,
  type: string,
  sizeBytes: number = 1024
): File {
  const file = new File([new ArrayBuffer(sizeBytes)], name, { type });
  return file;
}

describe("fileMatchesAccept", () => {
  it("matches a MIME wildcard like image/*", () => {
    expect(
      fileMatchesAccept(makeFile("pic.png", "image/png"), "image/*")
    ).toBe(true);
    expect(
      fileMatchesAccept(makeFile("doc.pdf", "application/pdf"), "image/*")
    ).toBe(false);
  });

  it("matches an exact MIME type", () => {
    expect(
      fileMatchesAccept(makeFile("pic.png", "image/png"), "image/png")
    ).toBe(true);
    expect(
      fileMatchesAccept(makeFile("pic.jpg", "image/jpeg"), "image/png")
    ).toBe(false);
  });

  it("matches a file extension", () => {
    expect(fileMatchesAccept(makeFile("doc.pdf", "", 1024), ".pdf")).toBe(true);
    expect(fileMatchesAccept(makeFile("doc.txt", "", 1024), ".pdf")).toBe(
      false
    );
  });

  it("matches any entry in a comma-separated list", () => {
    const accept = "image/png,image/jpeg";
    expect(fileMatchesAccept(makeFile("a.png", "image/png"), accept)).toBe(
      true
    );
    expect(fileMatchesAccept(makeFile("b.jpg", "image/jpeg"), accept)).toBe(
      true
    );
    expect(fileMatchesAccept(makeFile("c.gif", "image/gif"), accept)).toBe(
      false
    );
  });
});

describe("fileTypeDisplayName", () => {
  it("names common MIME types in plain words", () => {
    expect(fileTypeDisplayName(makeFile("doc.pdf", "application/pdf"))).toBe(
      "PDF"
    );
    expect(fileTypeDisplayName(makeFile("notes.txt", "text/plain"))).toBe(
      "text file"
    );
    expect(fileTypeDisplayName(makeFile("pic.png", "image/png"))).toBe("PNG");
  });

  it("falls back to the file extension", () => {
    expect(fileTypeDisplayName(makeFile("data.csv", ""))).toBe("CSV");
  });
});

describe("DropTarget", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function render(ui: React.ReactElement) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
    });
  }

  function makeProps(overrides: Record<string, unknown> = {}) {
    const fileInputRef = { current: document.createElement("input") };
    fileInputRef.current.type = "file";
    const clickSpy = vi
      .spyOn(fileInputRef.current, "click")
      .mockImplementation(() => {});
    return {
      accept: "image/*",
      maxSizeBytes: 10 * 1024 * 1024,
      maxSizeLabel: "10 MB",
      acceptDescription: "a PNG, JPEG or WebP picture",
      subjectNoun: "picture",
      onFile: vi.fn(),
      fileInputRef,
      hint: "Drop a picture here or choose a file",
      clickSpy,
      ...overrides,
    };
  }

  function getDropZone() {
    const zone = container?.querySelector('[data-testid="drop-target-zone"]');
    if (!zone) throw new Error("drop zone not found");
    return zone as HTMLElement;
  }

  function dragEvent(
    type: string,
    files: File[] = []
  ): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files },
    });
    return event;
  }

  it("highlights on drag over and clears on drag leave", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();

    act(() => {
      zone.dispatchEvent(dragEvent("dragover"));
    });
    expect(zone.style.outline).toContain("dashed");
    expect(zone.getAttribute("data-drag-over")).toBe("true");

    act(() => {
      zone.dispatchEvent(dragEvent("dragleave"));
    });
    expect(zone.style.outline).toBe("none");
    expect(zone.getAttribute("data-drag-over")).toBe("false");
  });

  it("clears the highlight on drop", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();

    act(() => {
      zone.dispatchEvent(dragEvent("dragover"));
    });
    act(() => {
      zone.dispatchEvent(
        dragEvent("drop", [makeFile("pic.png", "image/png")])
      );
    });
    expect(zone.style.outline).toBe("none");
    expect(zone.getAttribute("data-drag-over")).toBe("false");
  });

  it("passes a dropped file that matches to the handler", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();
    const file = makeFile("pic.png", "image/png");

    act(() => {
      zone.dispatchEvent(dragEvent("drop", [file]));
    });

    expect(props.onFile).toHaveBeenCalledWith(file);
  });

  it("refuses a wrong-type file with its reason and no handler call", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();

    act(() => {
      zone.dispatchEvent(
        dragEvent("drop", [makeFile("doc.pdf", "application/pdf")])
      );
    });

    expect(props.onFile).not.toHaveBeenCalled();
    const alert = container?.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("PDF");
    expect(alert?.textContent).toContain("a PNG, JPEG or WebP picture");
  });

  it("refuses an oversize file with its reason and no handler call", () => {
    const props = makeProps({ maxSizeBytes: 1024 });
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();
    const bigFile = makeFile("big.png", "image/png", 2 * 1024 * 1024);

    act(() => {
      zone.dispatchEvent(dragEvent("drop", [bigFile]));
    });

    expect(props.onFile).not.toHaveBeenCalled();
    const alert = container?.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("2.0 MB");
    expect(alert?.textContent).toContain("10 MB");
  });

  it("opens the picker on click", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();

    act(() => {
      zone.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(props.clickSpy).toHaveBeenCalled();
  });

  it("opens the picker on Enter", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();

    act(() => {
      zone.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });

    expect(props.clickSpy).toHaveBeenCalled();
  });

  it("opens the picker on Space", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    const zone = getDropZone();

    act(() => {
      zone.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true })
      );
    });

    expect(props.clickSpy).toHaveBeenCalled();
  });

  it("shows the hint line", () => {
    const props = makeProps();
    render(
      <DropTarget {...props}>
        <span>Upload</span>
      </DropTarget>
    );
    expect(container?.textContent).toContain(
      "Drop a picture here or choose a file"
    );
  });
});
