/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";
import type { ReactNode } from "react";

// Seam under test: the two character-portrait upload controls (ticket
// #727, spec #707) -- the portrait uploader dialog on the create-character
// page and the change name and portrait dialog in a character's settings.
// A dropped picture must go down the same path a picked file takes (the
// crop step opens, and saving uploads it), a dropped file of the wrong
// type or over the size limit must show the reason in plain words and
// upload nothing, and clicking the control or pressing Enter on it must
// still open the file picker. The drop target itself is covered by its
// own unit tests; these tests prove the portrait dialogs adopt it with
// the pickers' own limits. Store, snackbar and avatar-editor boundaries
// are mocked; the dialogs and the shared drop target are real.

const snackbarError = vi.fn();
const updateCharacter = vi.fn(() => Promise.resolve());
const updatePortrait = vi.fn(() => Promise.resolve());
const removePortrait = vi.fn(() => Promise.resolve());

const state = {
  auth: { uid: "user-1" },
  appState: {
    screenReaderAnnouncement: undefined as string | undefined,
    screenReaderAnnouncementId: 0,
  },
  characters: {
    currentCharacter: {
      currentCharacter: {
        name: "Kira",
        profileImage: undefined as
          | { filename: string; position: { x: number; y: number }; scale: number }
          | undefined,
      },
      currentCharacterId: "character-1",
      updateCurrentCharacter: updateCharacter,
      updateCurrentCharacterPortrait: updatePortrait,
      removeCurrentCharacterPortrait: removePortrait,
    },
    characterPortraitMap: {} as Record<string, { url?: string }>,
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));
vi.mock("providers/SnackbarProvider", () => ({
  useSnackbar: () => ({
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: (message: string) => snackbarError(message),
  }),
  SnackbarProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("providers/SnackbarProvider/useSnackbar", () => ({
  useSnackbar: () => ({
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: (message: string) => snackbarError(message),
  }),
}));
vi.mock("react-avatar-editor", () => ({
  default: () => <div data-testid="avatar-editor" />,
}));

import { PortraitUploaderDialog } from "components/features/characters/PortraitUploaderDialog/PortraitUploaderDialog";
import { ChangeNamePortraitDialog } from "pages/Character/CharacterSheetPage/components/CharacterSettings/ChangeNamePortraitDialog";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const MB = 1024 * 1024;

function pictureFile(name = "pic.png"): File {
  return new File(["x"], name, { type: "image/png" });
}

function oversizedPicture(): File {
  const file = new File(["x"], "huge.png", { type: "image/png" });
  Object.defineProperty(file, "size", { value: 11 * MB });
  return file;
}

function textFile(): File {
  return new File(["not a picture"], "notes.txt", { type: "text/plain" });
}

describe("character portrait drop targets", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  function render(node: ReactNode) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>{node}</MemoryRouter>
        </ThemeProvider>
      );
    });
    return container;
  }

  function dropZone(): HTMLElement {
    const zone = document.body.querySelector(
      '[data-testid="drop-target-zone"]'
    );
    if (!zone) {
      throw new Error("no drop target zone");
    }
    return zone as HTMLElement;
  }

  function drop(file: File) {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [file] },
    });
    act(() => {
      dropZone().dispatchEvent(event);
    });
  }

  function alertText(): string | null {
    return document.body.querySelector('[role="alert"]')?.textContent ?? null;
  }

  function cropStepOpen(): boolean {
    return (
      document.body.querySelector('[data-testid="avatar-editor"]') !== null
    );
  }

  function buttonWithText(text: string): HTMLButtonElement {
    const button = Array.from(
      document.body.querySelectorAll("button")
    ).find((candidate) => candidate.textContent?.trim() === text);
    if (!button) {
      throw new Error(`no button named ${text}`);
    }
    return button;
  }

  describe("the portrait uploader dialog (character creation)", () => {
    function renderUploader(handleUpload = vi.fn(() => Promise.resolve())) {
      render(
        <PortraitUploaderDialog
          open={true}
          handleClose={() => {}}
          handleUpload={handleUpload}
        />
      );
      return handleUpload;
    }

    it("shows the hint line under the control", () => {
      renderUploader();
      expect(document.body.textContent).toContain(
        "Drop a picture here or choose a file"
      );
    });

    it("opens the crop step for a dropped picture, as picking does", () => {
      renderUploader();
      expect(cropStepOpen()).toBe(false);

      drop(pictureFile());

      expect(cropStepOpen()).toBe(true);
      expect(alertText()).toBeNull();
    });

    it("uploads a dropped picture when the dialog's Upload saves", async () => {
      const handleUpload = renderUploader();
      drop(pictureFile());

      await act(async () => {
        buttonWithText("Upload").click();
      });

      expect(handleUpload).toHaveBeenCalledWith(
        expect.any(File),
        1,
        { x: 0.5, y: 0.5 }
      );
    });

    it("refuses a dropped text file in plain words and opens no crop step", () => {
      const handleUpload = renderUploader();

      drop(textFile());

      expect(alertText()).toBe(
        "That file is a text file; pick a PNG, JPEG or WebP picture"
      );
      expect(cropStepOpen()).toBe(false);
      expect(handleUpload).not.toHaveBeenCalled();
    });

    it("refuses a dropped picture over the size limit in plain words", () => {
      const handleUpload = renderUploader();

      drop(oversizedPicture());

      expect(alertText()).toBe("That picture is 11 MB; the limit is 10 MB");
      expect(cropStepOpen()).toBe(false);
      expect(handleUpload).not.toHaveBeenCalled();
    });

    it("still opens the file picker on click and on Enter", () => {
      renderUploader();
      const clickSpy = vi
        .spyOn(HTMLInputElement.prototype, "click")
        .mockImplementation(() => {});

      act(() => {
        dropZone().dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      act(() => {
        dropZone().dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
        );
      });

      expect(clickSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe("the change name and portrait dialog (character settings)", () => {
    function renderSettings() {
      render(<ChangeNamePortraitDialog open={true} onClose={() => {}} />);
    }

    it("shows the hint line under the control", () => {
      renderSettings();
      expect(document.body.textContent).toContain(
        "Drop a picture here or choose a file"
      );
    });

    it("opens the crop step for a dropped picture, as picking does", () => {
      renderSettings();
      expect(cropStepOpen()).toBe(false);

      drop(pictureFile());

      expect(cropStepOpen()).toBe(true);
      expect(alertText()).toBeNull();
    });

    it("uploads a dropped picture when the dialog's Save saves", async () => {
      renderSettings();
      drop(pictureFile());

      await act(async () => {
        buttonWithText("Save Changes").click();
      });

      expect(updatePortrait).toHaveBeenCalledWith(expect.any(File), 1, {
        x: 0.5,
        y: 0.5,
      });
    });

    it("refuses a dropped text file in plain words and saves nothing", async () => {
      renderSettings();

      drop(textFile());

      expect(alertText()).toBe(
        "That file is a text file; pick a PNG, JPEG or WebP picture"
      );
      expect(cropStepOpen()).toBe(false);

      await act(async () => {
        buttonWithText("Save Changes").click();
      });
      expect(updatePortrait).not.toHaveBeenCalled();
      expect(removePortrait).not.toHaveBeenCalled();
    });

    it("refuses a dropped picture over the size limit in plain words", () => {
      renderSettings();

      drop(oversizedPicture());

      expect(alertText()).toBe("That picture is 11 MB; the limit is 10 MB");
      expect(cropStepOpen()).toBe(false);
    });

    it("still opens the file picker on click and on Enter", () => {
      renderSettings();
      const clickSpy = vi
        .spyOn(HTMLInputElement.prototype, "click")
        .mockImplementation(() => {});

      act(() => {
        dropZone().dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      act(() => {
        dropZone().dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
        );
      });

      expect(clickSpy).toHaveBeenCalledTimes(2);
    });
  });
});
