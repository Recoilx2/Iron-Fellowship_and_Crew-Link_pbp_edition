/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter, useLocation } from "react-router-dom";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listPlaysetLocations = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const listPlaysetNPCs = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const listPlaysetLore = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const listPlaysetRandomTables = vi.hoisted(() =>
  vi.fn().mockResolvedValue([])
);
const listPlaysetPlotSteps = vi.hoisted(() => vi.fn().mockResolvedValue([]));

vi.mock("api-calls/playsets/listPlaysetLocations", () => ({
  listPlaysetLocations,
}));
vi.mock("api-calls/playsets/deletePlaysetLocation", () => ({
  deletePlaysetLocation: vi.fn(),
}));
vi.mock("api-calls/playsets/listPlaysetNPCs", () => ({
  listPlaysetNPCs,
}));
vi.mock("api-calls/playsets/deletePlaysetNPC", () => ({
  deletePlaysetNPC: vi.fn(),
}));
vi.mock("api-calls/playsets/listPlaysetLore", () => ({
  listPlaysetLore,
}));
vi.mock("api-calls/playsets/deletePlaysetLore", () => ({
  deletePlaysetLore: vi.fn(),
}));
vi.mock("api-calls/playsets/playsetRandomTables", () => ({
  listPlaysetRandomTables,
  deletePlaysetRandomTable: vi.fn(),
}));
vi.mock("api-calls/playsets/playsetPlotSteps", () => ({
  listPlaysetPlotSteps,
  deletePlaysetPlotStep: vi.fn(),
  reorderPlaysetPlotSteps: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => vi.fn().mockResolvedValue(undefined),
}));
// The suggested-ruleset picker (#742) reads the ruleset catalogue
// through this hook; these suites prove the sections, so the hook
// answers with the two built-in entries instead of the database.
vi.mock("hooks/useRulesetCatalogue", () => ({
  useRulesetCatalogue: () => ({
    entries: [
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
      {
        id: "starforged",
        name: "Starforged",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ],
    loadFailed: false,
    loadFailureRef: null,
    pickedId: "classic",
    setPickedId: vi.fn(),
  }),
}));
vi.mock("components/shared/RichTextEditor/MarkdownEditor", () => ({
  MarkdownEditor: (props: {
    label: string;
    content: string;
    hideLabel?: boolean;
  }) => (
    <div>
      {!props.hideLabel && <span>{props.label}</span>}
      <textarea aria-label={props.label} value={props.content} readOnly />
    </div>
  ),
}));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => (
    <div>{props.markdown}</div>
  ),
}));

import { PlaysetContent } from "../PlaysetContent";

const theme = createTheme();

function playsetRow() {
  return {
    id: "playset-1",
    name: "The Drowned Coast",
    creator: "me",
    description: "A starter world.",
    introduction: "Welcome to the opening.",
    content_filter: {},
    suggested_ruleset_id: null,
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
  };
}

describe("PlaysetContent sections (#760)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    listPlaysetLocations.mockResolvedValue([]);
    listPlaysetNPCs.mockResolvedValue([]);
    listPlaysetLore.mockResolvedValue([]);
    listPlaysetRandomTables.mockResolvedValue([]);
    listPlaysetPlotSteps.mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location">{location.search}</div>;
  }

  async function renderContent(initialEntry = "/adventures/playset-1") {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <PlaysetContent
              playset={playsetRow()}
              isCreator={true}
              onUpdate={() => undefined}
            />
            <LocationProbe />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  function sidebarButtons(view: HTMLElement): HTMLElement[] {
    const nav =
      view.querySelector('nav[aria-label="Adventure sections"]') ??
      view.querySelector("nav");
    expect(nav).not.toBeNull();
    return [...nav!.querySelectorAll("button")];
  }

  it("lists the six sections in order with item counts once loaded", async () => {
    listPlaysetNPCs.mockResolvedValue([
      { npc: { id: "npc-1", name: "Miri", shared_with_players: false } },
      { npc: { id: "npc-2", name: "Orrin", shared_with_players: true } },
    ]);
    listPlaysetLocations.mockResolvedValue([
      { location: { id: "loc-1", name: "Harbour", shared_with_players: false } },
    ]);
    listPlaysetPlotSteps.mockResolvedValue([
      { id: "step-1", title: "One", summary: "", details: "", done: false },
      { id: "step-2", title: "Two", summary: "", details: "", done: false },
      { id: "step-3", title: "Three", summary: "", details: "", done: false },
    ]);
    listPlaysetRandomTables.mockResolvedValue([
      {
        id: "table-1",
        name: "Weather",
        shared_with_players: false,
        die_size: 6,
        rows: [],
      },
    ]);

    const view = await renderContent();

    const entries = sidebarButtons(view).map((b) =>
      b.textContent?.trim().replace(/\s+/g, " ")
    );
    expect(entries).toEqual([
      "Story 3",
      "NPCs 2",
      "Locations 1",
      "Lore 0",
      "Random tables 1",
      "Rules and filters",
    ]);
  });

  it("choosing NPCs in the section list puts section=npcs in the address and marks the entry", async () => {
    const view = await renderContent();

    const npcs = sidebarButtons(view).find((b) =>
      b.textContent?.includes("NPCs")
    );
    expect(npcs).not.toBeUndefined();
    await act(async () => {
      npcs!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "?section=npcs"
    );
    expect(npcs!.getAttribute("aria-current")).toBe("true");
  });

  it("shows Hidden from players or Players can see this on each row from its sharing setting", async () => {
    listPlaysetNPCs.mockResolvedValue([
      { npc: { id: "npc-1", name: "Miri", shared_with_players: false } },
      { npc: { id: "npc-2", name: "Orrin", shared_with_players: true } },
    ]);

    const view = await renderContent();

    expect(view.textContent).toContain("Hidden from players");
    expect(view.textContent).toContain("Players can see this");
    expect(view.textContent).not.toContain("Not shared with players");
    expect(view.textContent).not.toContain("Shared with players");
  });

  it("on a phone a section named in the address scrolls to the top instead of scrolling its panel into view", async () => {
    // A browser reads a query starting with "@media" as invalid (it
    // never matches); MUI strips the prefix before calling
    // matchMedia. The stub keeps that platform behaviour, so handing
    // the raw breakpoint string to matchMedia fails this test.
    const scrollTo = vi.fn();
    const scrollIntoView = vi.fn();
    const matchMedia = vi.fn((query: string) => ({
      matches: !query.startsWith("@media") && query.includes("max-width"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));
    const originalScrollTo = window.scrollTo;
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMedia,
    });
    window.scrollTo = scrollTo;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await renderContent("/adventures/playset-1?section=npcs");

      expect(scrollTo).toHaveBeenCalledWith(0, 0);
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      window.scrollTo = originalScrollTo;
      Element.prototype.scrollIntoView = originalScrollIntoView;
      Reflect.deleteProperty(window, "matchMedia");
    }
  });

  it("marks the topmost panel in the scrollspy band when two panels sit in it", async () => {
    // jsdom has no layout or IntersectionObserver: stub both with
    // the geometry the browser showed -- NPCs scrolled to the top,
    // Locations' head still inside the 20%-30% band.
    type ObserverCallback = (
      entries: Array<{ target: Element; isIntersecting: boolean }>
    ) => void;
    let notify: ObserverCallback | undefined;
    class StubObserver {
      constructor(callback: ObserverCallback) {
        notify = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const bandTop = window.innerHeight * 0.2;
    const tops: Record<string, number> = {
      "playset-section-story": bandTop - 400,
      "playset-section-npcs": 10,
      "playset-section-locations": window.innerHeight * 0.25,
      "playset-section-lore": window.innerHeight * 0.25 + 160,
      "playset-section-tables": window.innerHeight * 0.25 + 320,
      "playset-section-rules": window.innerHeight * 0.25 + 480,
    };
    const originalObserver = (
      globalThis as { IntersectionObserver?: unknown }
    ).IntersectionObserver;
    const originalRect = Element.prototype.getBoundingClientRect;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
      StubObserver;
    Element.prototype.getBoundingClientRect = function () {
      const top = tops[(this as HTMLElement).id];
      if (top === undefined) {
        return originalRect.call(this);
      }
      const height = 160;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 100,
        bottom: top + height,
        width: 100,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    };
    try {
      const view = await renderContent();
      const buttons = sidebarButtons(view);
      const byTitle = (title: string) =>
        buttons.find((b) => b.textContent?.includes(title))!;

      act(() => {
        notify?.(
          ["npcs", "locations"].map((key) => ({
            target: view.querySelector(`#playset-section-${key}`)!,
            isIntersecting: true,
          }))
        );
      });

      expect(byTitle("NPCs").getAttribute("aria-current")).toBe("true");
      expect(byTitle("Locations").getAttribute("aria-current")).toBeNull();
    } finally {
      Element.prototype.getBoundingClientRect = originalRect;
      (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
        originalObserver;
    }
  });

  it("marks a short panel scrolled to the top, not the next panel whose head sits in the band", async () => {
    // An empty Lore panel is ~110px tall: scrolled to the top it
    // ends above the 20% band, leaving Random tables' head as the
    // band's topmost panel. The panel straddling the scrollport
    // top is the one in view, so Lore is marked.
    type ObserverCallback = (
      entries: Array<{ target: Element; isIntersecting: boolean }>
    ) => void;
    let notify: ObserverCallback | undefined;
    class StubObserver {
      constructor(callback: ObserverCallback) {
        notify = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const tops: Record<string, number> = {
      "playset-section-story": -400,
      "playset-section-npcs": -300,
      "playset-section-locations": -200,
      "playset-section-lore": 8,
      "playset-section-tables": 140,
      "playset-section-rules": 260,
    };
    const heights: Record<string, number> = {
      "playset-section-lore": 110,
      "playset-section-tables": 110,
    };
    const originalObserver = (
      globalThis as { IntersectionObserver?: unknown }
    ).IntersectionObserver;
    const originalRect = Element.prototype.getBoundingClientRect;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
      StubObserver;
    Element.prototype.getBoundingClientRect = function () {
      const top = tops[(this as HTMLElement).id];
      if (top === undefined) {
        return originalRect.call(this);
      }
      const height = heights[(this as HTMLElement).id] ?? 160;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 100,
        bottom: top + height,
        width: 100,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    };
    try {
      const view = await renderContent();
      const buttons = sidebarButtons(view);
      const byTitle = (title: string) =>
        buttons.find((b) => b.textContent?.includes(title))!;

      act(() => {
        notify?.(
          ["lore", "tables"].map((key) => ({
            target: view.querySelector(`#playset-section-${key}`)!,
            isIntersecting: true,
          }))
        );
      });

      expect(byTitle("Lore").getAttribute("aria-current")).toBe("true");
      expect(byTitle("Random tables").getAttribute("aria-current")).toBeNull();
    } finally {
      Element.prototype.getBoundingClientRect = originalRect;
      (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
        originalObserver;
    }
  });

  it("marks a short panel landed below the scroll margin, not the next panel in the band (#747)", async () => {
    // The browser geometry behind the #747 e2e failure: scrolling
    // the ~110px Lore panel's heading to the top lands the panel
    // ~32px down (the content area's top offset, plus whatever
    // scroll the page could not supply), short of the 20% band, so
    // Random tables' head is the band's topmost panel. The panel
    // at the top of the scrollport is still the one in view.
    type ObserverCallback = (
      entries: Array<{ target: Element; isIntersecting: boolean }>
    ) => void;
    let notify: ObserverCallback | undefined;
    class StubObserver {
      constructor(callback: ObserverCallback) {
        notify = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const tops: Record<string, number> = {
      "playset-section-story": -900,
      "playset-section-npcs": -700,
      "playset-section-locations": -300,
      "playset-section-lore": 32,
      "playset-section-tables": 166,
      "playset-section-rules": 320,
    };
    const heights: Record<string, number> = {
      "playset-section-lore": 110,
      "playset-section-tables": 130,
    };
    const originalObserver = (
      globalThis as { IntersectionObserver?: unknown }
    ).IntersectionObserver;
    const originalRect = Element.prototype.getBoundingClientRect;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
      StubObserver;
    Element.prototype.getBoundingClientRect = function () {
      const top = tops[(this as HTMLElement).id];
      if (top === undefined) {
        return originalRect.call(this);
      }
      const height = heights[(this as HTMLElement).id] ?? 160;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 100,
        bottom: top + height,
        width: 100,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    };
    try {
      const view = await renderContent();
      const buttons = sidebarButtons(view);
      const byTitle = (title: string) =>
        buttons.find((b) => b.textContent?.includes(title))!;

      act(() => {
        notify?.(
          ["lore", "tables"].map((key) => ({
            target: view.querySelector(`#playset-section-${key}`)!,
            isIntersecting: true,
          }))
        );
      });

      expect(byTitle("Lore").getAttribute("aria-current")).toBe("true");
      expect(byTitle("Random tables").getAttribute("aria-current")).toBeNull();
    } finally {
      Element.prototype.getBoundingClientRect = originalRect;
      (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
        originalObserver;
    }
  });

  it("does not let the settled re-scroll yank back a reader who scrolled to another panel", async () => {
    // A deep link's settled re-scroll (600 ms, for asynchronously
    // loaded panels above the target) must not override a scroll to
    // another panel in that window: the scrollspy's mark has moved
    // off the address's section by then.
    type ObserverCallback = (
      entries: Array<{ target: Element; isIntersecting: boolean }>
    ) => void;
    let notify: ObserverCallback | undefined;
    class StubObserver {
      constructor(callback: ObserverCallback) {
        notify = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const bandTop = window.innerHeight * 0.2;
    const tops: Record<string, number> = {
      "playset-section-story": bandTop - 400,
      "playset-section-npcs": bandTop - 300,
      "playset-section-locations": bandTop + 160,
      "playset-section-lore": bandTop + 20,
      "playset-section-tables": bandTop + 320,
      "playset-section-rules": bandTop + 480,
    };
    const originalObserver = (
      globalThis as { IntersectionObserver?: unknown }
    ).IntersectionObserver;
    const originalRect = Element.prototype.getBoundingClientRect;
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
      StubObserver;
    Element.prototype.getBoundingClientRect = function () {
      const top = tops[(this as HTMLElement).id];
      if (top === undefined) {
        return originalRect.call(this);
      }
      const height = 160;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 100,
        bottom: top + height,
        width: 100,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    };
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const view = await renderContent("/adventures/playset-1?section=npcs");

      // The reader scrolls to Lore inside the settled window: the
      // scrollspy marks Lore as the panel in view.
      act(() => {
        notify?.([
          {
            target: view.querySelector("#playset-section-lore")!,
            isIntersecting: true,
          },
        ]);
      });
      const loreButton = sidebarButtons(view).find((b) =>
        b.textContent?.includes("Lore")
      );
      expect(loreButton?.getAttribute("aria-current")).toBe("true");

      const scrollsAtMark = scrollIntoView.mock.calls.length;
      // Past the settled window: no further scroll fires.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 700));
      });
      expect(scrollIntoView.mock.calls.length).toBe(scrollsAtMark);
    } finally {
      Element.prototype.getBoundingClientRect = originalRect;
      Element.prototype.scrollIntoView = originalScrollIntoView;
      (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
        originalObserver;
    }
  });

  it("shows one Introduction heading and keeps Introduction as the editor's accessible name", async () => {
    const view = await renderContent();

    const headings = [...view.querySelectorAll("h2")].filter(
      (h) => h.textContent?.trim() === "Introduction"
    );
    expect(headings).toHaveLength(1);
    expect(
      view.querySelector("textarea[aria-label='Introduction']")
    ).not.toBeNull();
    // No visible editor label stands over the introduction.
    const visibleLabels = [...view.querySelectorAll("span")].filter(
      (s) =>
        s.textContent?.trim() === "Introduction" &&
        s.tagName === "SPAN" &&
        !s.closest("h2")
    );
    expect(visibleLabels).toHaveLength(0);
  });
});
