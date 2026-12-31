/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

// Seam under test: the World page's GM tabs (#803) through the page
// itself -- a world GM sees Threats, Pictures and Book after Plot
// steps and opens each empty tab; a player sees none of them and a
// player's tab=book address falls back to World Details. The other
// tab bodies are marked stubs; what this misses is the data inside
// the tabs the later tickets fill, and the real browser flow (the
// new e2e spec).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// APP_VERSION is a build-time define (vite.config.ts) the page and the
// layout it renders through read at module scope.
(globalThis as unknown as { APP_VERSION: string }).APP_VERSION = "test";

// jsdom has no matchMedia, which the frame's phone check reads.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }),
});

const fake = vi.hoisted(() => ({
  isWorldGM: false,
  gmCheckSettled: true,
  search: "",
  state: {
    auth: { uid: "viewer-1" },
    worlds: {
      loading: false,
      deleteWorld: async () => undefined,
      currentWorld: {
        currentWorldId: "world-1",
        currentWorld: {
          name: "Test World",
          ownerIds: ["owner-1"],
        },
      },
    },
  },
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => () => undefined,
  useSearchParams: () => [new URLSearchParams(fake.search)],
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => () => Promise.resolve(),
}));
vi.mock("../hooks/useSyncStore", () => ({
  useSyncStore: () => ({
    isWorldGM: fake.isWorldGM,
    gmCheckSettled: fake.gmCheckSettled,
  }),
}));
vi.mock("stores/store", () => ({
  useStore: (selector: (state: typeof fake.state) => unknown) =>
    selector(fake.state),
}));
vi.mock("components/features/worlds/useWorldPermissions", () => ({
  useWorldPermissions: () => ({ showGMFields: fake.isWorldGM }),
}));
vi.mock("components/features/worlds/WorldSheet", () => ({
  WorldSheet: () => <div>World Details content</div>,
}));
vi.mock("components/features/worlds/Locations", () => ({
  LocationsSection: () => <div>Locations content</div>,
}));
vi.mock("components/features/worlds/NPCSection", () => ({
  NPCSection: () => <div>NPCs content</div>,
}));
vi.mock("components/features/worlds/Lore", () => ({
  LoreSection: () => <div>Lore content</div>,
}));
vi.mock("components/features/worlds/PlotSteps", () => ({
  PlotStepsSection: () => <div>Plot steps content</div>,
}));
vi.mock("components/features/export/ExportDialog", () => ({
  ExportDialog: () => null,
}));
vi.mock("services/export/exporters/exportWorld", () => ({
  WorldExporter: class {},
}));
vi.mock("services/export", () => ({
  Exporter: class {},
}));
vi.mock("providers/HeadProvider/Head", () => ({
  Head: () => null,
}));
// The real frame pulls in the app update dialog, which reads the
// build-time APP_VERSION define at module scope; the tabs under test
// do not need the frame.
vi.mock("components/shared/Layout", () => ({
  PageContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  PageHeader: () => null,
}));
vi.mock("components/shared/LinkComponent", () => ({
  LinkComponent: () => null,
}));

import { WorldSheetPage } from "../WorldSheetPage";

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

function renderPage() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  act(() => {
    root.render(
      <ThemeProvider theme={createTheme()}>
        <WorldSheetPage />
      </ThemeProvider>
    );
  });
  return container;
}

beforeEach(() => {
  fake.isWorldGM = false;
  fake.gmCheckSettled = true;
  fake.search = "";
  window.history.replaceState(null, "", "/worlds/world-1");
});

function unmountAll() {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
}

afterEach(unmountAll);

describe("WorldSheetPage GM tabs (#803)", () => {
  it("shows a GM the Threats, Pictures and Book tabs after Plot steps, each with its empty state", () => {
    fake.isWorldGM = true;
    const view = renderPage();

    const plotSteps = view.textContent?.indexOf("Plot steps") ?? -1;
    for (const label of ["Threats", "Pictures", "Book"]) {
      const at = view.textContent?.indexOf(label) ?? -1;
      expect(at, label).toBeGreaterThan(plotSteps);
    }

    // Clicking a GM tab opens it too (a tab that renders but does
    // not switch the page on click fails here).
    const threatsTab = Array.from(view.querySelectorAll("button")).find(
      (button) => button.textContent === "Threats"
    );
    expect(threatsTab, "Threats tab button").toBeDefined();
    act(() => {
      threatsTab?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
    expect(view.textContent).toContain("No threats yet.");

    // Opening each tab by its address shows its empty state.
    unmountAll();
    fake.search = "tab=threats";
    expect(renderPage().textContent).toContain("No threats yet.");

    unmountAll();
    fake.search = "tab=pictures";
    expect(renderPage().textContent).toContain("No pictures yet.");

    unmountAll();
    fake.search = "tab=book";
    expect(renderPage().textContent).toContain(
      "No source book: this campaign didn't start from an adventure with one."
    );
  });

  it("shows a player none of the GM tabs, and a player's tab=book falls back to World Details", () => {
    fake.isWorldGM = false;
    fake.search = "tab=book";
    window.history.replaceState(null, "", "/worlds/world-1?tab=book");

    const view = renderPage();

    for (const label of ["Threats", "Pictures", "Book"]) {
      expect(view.textContent).not.toContain(label);
    }
    expect(view.textContent).toContain("World Details content");
    expect(view.textContent).not.toContain("No source book");
    expect(new URLSearchParams(window.location.search).get("tab")).toBe(
      "details"
    );
  });
});
