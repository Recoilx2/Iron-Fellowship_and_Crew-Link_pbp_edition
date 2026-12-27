/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";
import type { ReactNode } from "react";

// Seam under test: the location map options menu adopts the shared drop
// target (ticket #723). A dropped file that passes the picker's own checks
// goes to the same handler a picked file goes to; a refused file shows its
// reason in plain words directly under the control and uploads nothing.
// The store and snackbar boundaries are mocked; the menu and the drop
// target are real.

const snackbarError = vi.fn();
const uploadLocationMapBackground = vi.fn(() => Promise.resolve());
const removeLocationMapBackground = vi.fn(() => Promise.resolve());
const updateLocation = vi.fn(() => Promise.resolve());

const state = {
  worlds: {
    currentWorld: {
      currentWorldLocations: {
        locationMap: {},
        updateLocation,
        uploadLocationMapBackground,
        removeLocationMapBackground,
      },
    },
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
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => () => Promise.resolve(),
  ConfirmProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { MapOverflowOptionsMenu } from "components/features/worlds/Locations/LocationMap/MapOverflowOptionsMenu";
import { MapBackgroundImageFit, MapStrokeColors } from "types/Locations.type";

const grey = {
  light: "#666",
  main: "#444",
  dark: "#222",
  contrastText: "#fff",
};
const theme = createTheme({
  palette: {
    darkGrey: grey,
    background: {
      paperInlay: "#eee",
      paperInlayDarker: "#ddd",
      mapBackground: "#ccc",
    },
  },
  fontFamilyTitle: "serif",
});

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const MB = 1024 * 1024;

describe("the map options menu's drop target", () => {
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

  function renderMenu() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <MapOverflowOptionsMenu
              locationId={"location-1"}
              hasBackgroundImage={false}
              mapStrokeColor={MapStrokeColors.Dark}
              mapBackgroundImageFit={MapBackgroundImageFit.Contain}
            />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
  }

  function getZone(): HTMLElement {
    const zone = container?.querySelector('[data-testid="drop-target-zone"]');
    if (!zone) {
      throw new Error("drop zone not found");
    }
    return zone as HTMLElement;
  }

  function dropFile(file: File) {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [file] } });
    act(() => {
      getZone().dispatchEvent(event);
    });
  }

  it("sends a dropped image down the picked-file path", () => {
    renderMenu();
    const file = new File(["x"], "map.png", { type: "image/png" });

    dropFile(file);

    expect(uploadLocationMapBackground).toHaveBeenCalledWith(
      "location-1",
      file
    );
    expect(container?.querySelector('[role="alert"]')).toBeNull();
  });

  it("refuses a dropped text file in plain words under the control and uploads nothing", () => {
    renderMenu();

    dropFile(new File(["x"], "notes.txt", { type: "text/plain" }));

    expect(uploadLocationMapBackground).not.toHaveBeenCalled();
    expect(snackbarError).not.toHaveBeenCalled();
    const alert = container?.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(
      "That file is a text file; pick a PNG, JPEG or WebP picture"
    );
  });

  it("refuses a dropped oversize image with its reason and uploads nothing", () => {
    renderMenu();
    const file = new File(["x"], "huge.png", { type: "image/png" });
    Object.defineProperty(file, "size", { value: 11 * MB });

    dropFile(file);

    expect(uploadLocationMapBackground).not.toHaveBeenCalled();
    expect(snackbarError).not.toHaveBeenCalled();
    const alert = container?.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("That picture is 11 MB; the limit is 10 MB");
  });

  it("opens the options menu when the target is clicked", () => {
    renderMenu();
    const button = container?.querySelector('button[aria-label="Map Options"]');
    expect(button?.getAttribute("aria-expanded")).toBe("false");

    act(() => {
      getZone().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(button?.getAttribute("aria-expanded")).toBe("true");
  });
});
