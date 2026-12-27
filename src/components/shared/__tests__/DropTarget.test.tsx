/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider } from "@mui/material";
import { getTheme } from "providers/ThemeProvider/themes";
import { ThemeType, Themes } from "providers/ThemeProvider/themes/theme.types";
import { DropTarget, type DropTargetProps } from "../DropTarget";
import {
  fileMatchesAccept,
  fileSizeMB,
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
  return new File([new ArrayBuffer(sizeBytes)], name, { type });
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

describe("fileSizeMB", () => {
  it("names whole megabytes without a decimal", () => {
    expect(fileSizeMB(14 * 1024 * 1024)).toBe("14");
  });

  it("keeps one decimal for fractional megabytes", () => {
    expect(fileSizeMB(14.5 * 1024 * 1024)).toBe("14.5");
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

  function makeProps(
    overrides: Partial<Omit<DropTargetProps, "children">> = {}
  ) {
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    const clickSpy = vi
      .spyOn(fileInput, "click")
      .mockImplementation(() => {});
    const props = Object.assign(
      {
        accept: "image/*",
        maxSizeBytes: 10 * 1024 * 1024,
        maxSizeLabel: "10 MB",
        acceptDescription: "a PNG, JPEG or WebP picture",
        subjectNoun: "picture",
        onFile: vi.fn(),
        fileInputRef: { current: fileInput },
        label: "Picture upload",
        hint: "Drop a picture here or choose a file",
      } satisfies Omit<DropTargetProps, "children">,
      overrides
    );
    return { props, clickSpy };
  }

  function renderTarget(
    props: Omit<DropTargetProps, "children">,
    children?: React.ReactNode
  ) {
    render(
      <DropTarget {...props}>{children ?? <span>Upload</span>}</DropTarget>
    );
  }

  function getZone() {
    const zone = container?.querySelector('[data-testid="drop-target-zone"]');
    if (!zone) throw new Error("drop zone not found");
    return zone as HTMLElement;
  }

  function dragEvent(
    type: string,
    options: { files?: File[]; relatedTarget?: EventTarget | null } = {}
  ): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files: options.files ?? [] },
    });
    if (options.relatedTarget !== undefined) {
      Object.defineProperty(event, "relatedTarget", {
        value: options.relatedTarget,
      });
    }
    return event;
  }

  it("highlights on drag over and clears on drag leave", () => {
    const { props } = makeProps();
    renderTarget(props);
    const zone = getZone();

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

  it("keeps the highlight while the drag moves inside the target", () => {
    const { props } = makeProps();
    renderTarget(props, <span data-testid="child">Upload</span>);
    const zone = getZone();
    const child = container?.querySelector('[data-testid="child"]');
    if (!child) throw new Error("child not found");

    act(() => {
      zone.dispatchEvent(dragEvent("dragover"));
    });
    act(() => {
      zone.dispatchEvent(dragEvent("dragleave", { relatedTarget: child }));
    });
    expect(zone.getAttribute("data-drag-over")).toBe("true");

    act(() => {
      zone.dispatchEvent(
        dragEvent("dragleave", { relatedTarget: document.body })
      );
    });
    expect(zone.getAttribute("data-drag-over")).toBe("false");
  });

  it("clears the highlight on drop", () => {
    const { props } = makeProps();
    renderTarget(props);
    const zone = getZone();

    act(() => {
      zone.dispatchEvent(dragEvent("dragover"));
    });
    act(() => {
      zone.dispatchEvent(
        dragEvent("drop", { files: [makeFile("pic.png", "image/png")] })
      );
    });
    expect(zone.style.outline).toBe("none");
    expect(zone.getAttribute("data-drag-over")).toBe("false");
  });

  it("passes a dropped file that matches to the handler", () => {
    const { props } = makeProps();
    renderTarget(props);
    const zone = getZone();
    const file = makeFile("pic.png", "image/png");

    act(() => {
      zone.dispatchEvent(dragEvent("drop", { files: [file] }));
    });

    expect(props.onFile).toHaveBeenCalledWith(file);
    expect(container?.querySelector('[role="alert"]')).toBeNull();
  });

  it("refuses a wrong-type file with its reason and no handler call", () => {
    const { props } = makeProps();
    renderTarget(props);
    const zone = getZone();

    act(() => {
      zone.dispatchEvent(
        dragEvent("drop", { files: [makeFile("doc.pdf", "application/pdf")] })
      );
    });

    expect(props.onFile).not.toHaveBeenCalled();
    const alert = container?.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(
      "That file is a PDF; pick a PNG, JPEG or WebP picture"
    );
  });

  it("refuses an oversize file with its reason and no handler call", () => {
    const { props } = makeProps({
      maxSizeBytes: 1024,
      maxSizeLabel: "1 KB",
    });
    renderTarget(props);
    const zone = getZone();
    const bigFile = makeFile("big.png", "image/png", 2 * 1024 * 1024);

    act(() => {
      zone.dispatchEvent(dragEvent("drop", { files: [bigFile] }));
    });

    expect(props.onFile).not.toHaveBeenCalled();
    const alert = container?.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("That picture is 2 MB; the limit is 1 KB");
  });

  it("clears an earlier refusal when a passing file drops", () => {
    const { props } = makeProps();
    renderTarget(props);
    const zone = getZone();

    act(() => {
      zone.dispatchEvent(
        dragEvent("drop", { files: [makeFile("doc.pdf", "application/pdf")] })
      );
    });
    expect(container?.querySelector('[role="alert"]')).not.toBeNull();

    const file = makeFile("pic.png", "image/png");
    act(() => {
      zone.dispatchEvent(dragEvent("drop", { files: [file] }));
    });
    expect(container?.querySelector('[role="alert"]')).toBeNull();
    expect(props.onFile).toHaveBeenCalledWith(file);
  });

  it("opens the picker on click", () => {
    const { props, clickSpy } = makeProps();
    renderTarget(props);
    const zone = getZone();

    act(() => {
      zone.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(clickSpy).toHaveBeenCalled();
  });

  it("opens the picker on Enter", () => {
    const { props, clickSpy } = makeProps();
    renderTarget(props);
    const zone = getZone();

    act(() => {
      zone.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });

    expect(clickSpy).toHaveBeenCalled();
  });

  it("opens the picker on Space", () => {
    const { props, clickSpy } = makeProps();
    renderTarget(props);
    const zone = getZone();

    act(() => {
      zone.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true })
      );
    });

    expect(clickSpy).toHaveBeenCalled();
  });

  it("opens the picker when the wrapped control is clicked or pressed", () => {
    const { props, clickSpy } = makeProps();
    renderTarget(props, <button type="button">Upload Image</button>);
    const button = getZone().querySelector("button");
    if (!button) throw new Error("button not found");

    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    act(() => {
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });

    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it("activates through onActivate instead of the picker when given", () => {
    const onActivate = vi.fn();
    const { props, clickSpy } = makeProps({ onActivate });
    renderTarget(props);
    const zone = getZone();

    act(() => {
      zone.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onActivate).toHaveBeenCalled();
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("names the group, shows the hint line and keeps the wrapped control", () => {
    const { props } = makeProps();
    renderTarget(props, <button type="button">Upload Image</button>);
    const group = container?.querySelector('[role="group"]');
    expect(group?.getAttribute("aria-label")).toBe("Picture upload");
    expect(container?.textContent).toContain(
      "Drop a picture here or choose a file"
    );
    const button = getZone().querySelector("button");
    expect(button?.textContent).toBe("Upload Image");
  });
});
