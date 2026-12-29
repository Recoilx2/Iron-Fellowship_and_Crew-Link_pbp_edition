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
