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

  function fakeFileEntry(file: File) {
    return {
      isFile: true,
      isDirectory: false,
      name: file.name,
      fullPath: `/${file.name}`,
      file: (success: (file: File) => void) => success(file),
    };
  }

  function fakeDirEntry(name: string, children: unknown[]) {
    // One child per batch, like a large real folder: the walk must keep
    // reading until an empty batch, not stop after the first.
    let next = 0;
    return {
      isFile: false,
      isDirectory: true,
      name,
      fullPath: `/${name}`,
      createReader: () => ({
        readEntries: (success: (entries: unknown[]) => void) => {
          const batch = children.slice(next, next + 1);
          next += batch.length;
          success(batch);
        },
      }),
    };
  }

  function fakeUnreadableFileEntry(name: string) {
    return {
      isFile: true,
      isDirectory: false,
      name,
      fullPath: `/${name}`,
      file: (
        _success: (file: File) => void,
        error: (reason: unknown) => void
      ) => error(new Error("unreadable")),
    };
  }

  function folderDropEvent(entries: unknown[]): Event {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        items: entries.map((entry) => ({
          webkitGetAsEntry: () => entry,
        })),
      },
    });
    return event;
  }

  it("folder mode: dropping a folder gives every accepted file with its relative path and the refused one with its reason", async () => {
    const onFiles = vi.fn();
    const { props } = makeProps({ folder: true, onFiles });
    renderTarget(props);
    const aPng = makeFile("a.png", "image/png");
    const subJpg = makeFile("b.jpg", "image/jpeg");
    const notes = makeFile("notes.txt", "text/plain");
    const folder = fakeDirEntry("dropped", [
      fakeFileEntry(aPng),
      fakeDirEntry("sub", [fakeFileEntry(subJpg)]),
      fakeFileEntry(notes),
    ]);

    await act(async () => {
      getZone().dispatchEvent(folderDropEvent([folder]));
    });

    expect(onFiles).toHaveBeenCalledTimes(1);
    const result = onFiles.mock.calls[0]?.[0];
    expect(result.files).toEqual([
      { file: aPng, path: "a.png" },
      { file: subJpg, path: "sub/b.jpg" },
    ]);
    expect(result.refused).toEqual([
      {
        path: "notes.txt",
        reason: "That file is a text file; pick a PNG, JPEG or WebP picture",
      },
    ]);
    expect(props.onFile).not.toHaveBeenCalled();
  });

  it("folder mode: dropping several files gives each with its own name as its path", async () => {
    const onFiles = vi.fn();
    const { props } = makeProps({ folder: true, onFiles });
    renderTarget(props);
    const xPng = makeFile("x.png", "image/png");
    const yJpg = makeFile("y.jpg", "image/jpeg");

    await act(async () => {
      getZone().dispatchEvent(dragEvent("drop", { files: [xPng, yJpg] }));
    });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]?.[0]).toEqual({
      files: [
        { file: xPng, path: "x.png" },
        { file: yJpg, path: "y.jpg" },
      ],
      refused: [],
    });
  });

  it("folder mode: an oversize file in a drop is refused by path with its reason and the rest still go through", async () => {
    const onFiles = vi.fn();
    const { props } = makeProps({
      folder: true,
      onFiles,
      maxSizeBytes: 1024,
      maxSizeLabel: "1 KB",
    });
    renderTarget(props);
    const bigPng = makeFile("big.png", "image/png", 2 * 1024 * 1024);
    const okPng = makeFile("ok.png", "image/png");

    await act(async () => {
      getZone().dispatchEvent(
        dragEvent("drop", { files: [bigPng, okPng] })
      );
    });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]?.[0]).toEqual({
      files: [{ file: okPng, path: "ok.png" }],
      refused: [
        {
          path: "big.png",
          reason: "That picture is 2 MB; the limit is 1 KB",
        },
      ],
    });
  });

  it("folder mode: choosing a folder through the folder input gives the same list", async () => {
    const onFiles = vi.fn();
    const { props } = makeProps({ folder: true, onFiles });
    renderTarget(props);
    const input = container?.querySelector(
      '[data-testid="drop-target-folder-input"]'
    ) as HTMLInputElement | null;
    if (!input) throw new Error("folder input not found");
    expect(input.hasAttribute("webkitdirectory")).toBe(true);

    const button = Array.from(container?.querySelectorAll("button") ?? []).find(
      (candidate) => candidate.textContent === "Choose a folder"
    );
    if (!button) throw new Error("choose a folder button not found");
    const clickSpy = vi.spyOn(input, "click").mockImplementation(() => {});
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(clickSpy).toHaveBeenCalled();

    const aPng = makeFile("a.png", "image/png");
    Object.defineProperty(aPng, "webkitRelativePath", {
      value: "picked/a.png",
    });
    const subJpg = makeFile("b.jpg", "image/jpeg");
    Object.defineProperty(subJpg, "webkitRelativePath", {
      value: "picked/sub/b.jpg",
    });
    const notes = makeFile("notes.txt", "text/plain");
    Object.defineProperty(notes, "webkitRelativePath", {
      value: "picked/notes.txt",
    });
    Object.defineProperty(input, "files", {
      value: [aPng, subJpg, notes],
      configurable: true,
    });

    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]?.[0]).toEqual({
      files: [
        { file: aPng, path: "a.png" },
        { file: subJpg, path: "sub/b.jpg" },
      ],
      refused: [
        {
          path: "notes.txt",
          reason: "That file is a text file; pick a PNG, JPEG or WebP picture",
        },
      ],
    });
  });

  it("folder mode: a file that cannot be read is refused by path and the rest still go through", async () => {
    const onFiles = vi.fn();
    const { props } = makeProps({ folder: true, onFiles });
    renderTarget(props);
    const okPng = makeFile("ok.png", "image/png");
    const folder = fakeDirEntry("dropped", [
      fakeUnreadableFileEntry("broken.png"),
      fakeFileEntry(okPng),
    ]);

    await act(async () => {
      getZone().dispatchEvent(folderDropEvent([folder]));
    });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]?.[0]).toEqual({
      files: [{ file: okPng, path: "ok.png" }],
      refused: [
        { path: "broken.png", reason: "That file could not be read" },
      ],
    });
  });
});
