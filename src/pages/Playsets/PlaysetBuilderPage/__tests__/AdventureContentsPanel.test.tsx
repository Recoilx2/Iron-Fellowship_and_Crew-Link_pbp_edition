/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listPlaysetNPCs = vi.hoisted(() => vi.fn());
const listPlaysetLocations = vi.hoisted(() => vi.fn());
const listPlaysetLore = vi.hoisted(() => vi.fn());
const listPlaysetRandomTables = vi.hoisted(() => vi.fn());
const listPlaysetPlotSteps = vi.hoisted(() => vi.fn());
const getPlaysetRow = vi.hoisted(() => vi.fn());

// The panel's reads of what the adventure holds are the boundary this
// suite mocks; the listing, counts and expanding stay real.
vi.mock("react-router-dom", () => ({
  Link: (props: {
    to?: string;
    className?: string;
    children?: React.ReactNode;
  }) => (
    <a href={props.to ?? ""} className={props.className}>
      {props.children}
    </a>
  ),
}));
vi.mock("api-calls/playsets/listPlaysetNPCs", () => ({
  listPlaysetNPCs,
}));
vi.mock("api-calls/playsets/listPlaysetLocations", () => ({
  listPlaysetLocations,
}));
vi.mock("api-calls/playsets/listPlaysetLore", () => ({
  listPlaysetLore,
}));
vi.mock("api-calls/playsets/playsetRandomTables", () => ({
  listPlaysetRandomTables,
}));
vi.mock("api-calls/playsets/playsetPlotSteps", () => ({
  listPlaysetPlotSteps,
}));
vi.mock("api-calls/playsets/getPlaysetRow", () => ({
  getPlaysetRow,
}));

import { AdventureContentsPanel } from "../AdventureContentsPanel";

const theme = createTheme();

// Seam under test: the adventure contents panel (#752) against the
// boundary reads of the adventure's people, places, lore, random
// tables, plot steps and introduction.
describe("AdventureContentsPanel", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function stubReads(
    overrides: { introduction?: string; people?: string[] } = {}
  ) {
    listPlaysetNPCs.mockResolvedValue(
      (overrides.people ?? ["Harbour master Ilse", "Old Tam"]).map(
        (name) => ({ npc: { name } })
      )
    );
    listPlaysetLocations.mockResolvedValue([
      { location: { name: "Gullwatch Tower" } },
    ]);
    listPlaysetLore.mockResolvedValue([
      { lore: { name: "The Drowned Bell" } },
    ]);
    listPlaysetRandomTables.mockResolvedValue([{ name: "Harbour rumours" }]);
    listPlaysetPlotSteps.mockResolvedValue([
      { title: "Raise the harbour chain" },
      { title: "Ring the drowned bell" },
    ]);
    getPlaysetRow.mockResolvedValue({
      id: "playset-1",
      name: "The Drowned Coast",
      creator: "me",
      description: "",
      introduction:
        overrides.introduction ?? "The tide is coming in over the old road.",
      content_filter: {},
      created_at: "2026-12-15T12:00:00.000Z",
      updated_at: "2026-12-15T12:00:00.000Z",
    });
  }

  async function renderPanel() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <AdventureContentsPanel
            playsetId={"playset-1"}
            playsetName={"The Drowned Coast"}
          />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  function buttonByLabel(view: HTMLElement, label: string): HTMLElement {
    const button = view.querySelector<HTMLElement>(
      `button[aria-label="${label}"]`
    );
    if (!button) throw new Error(`no button labelled ${label}`);
    return button;
  }

  function expand(view: HTMLElement, label: string) {
    act(() => {
      buttonByLabel(view, label).click();
    });
  }

  it("lists each kind with its count, expanding to its names, and links to the adventure page", async () => {
    stubReads();
    const view = await renderPanel();

    expect(view.textContent).toContain("Adventure contents");
    expect(view.textContent).toContain("People (2)");
    expect(view.textContent).toContain("Places (1)");
    expect(view.textContent).toContain("Lore entries (1)");
    expect(view.textContent).toContain("Random tables (1)");
    expect(view.textContent).toContain("Plot steps (2)");
    expect(view.textContent).toContain("Introduction (1)");
    // Collapsed, the names hide until their row expands.
    expect(view.textContent).not.toContain("Harbour master Ilse");

    expand(view, "People (2)");
    expect(view.textContent).toContain("Harbour master Ilse");
    expect(view.textContent).toContain("Old Tam");

    expand(view, "Places (1)");
    expect(view.textContent).toContain("Gullwatch Tower");

    expand(view, "Lore entries (1)");
    expect(view.textContent).toContain("The Drowned Bell");

    expand(view, "Random tables (1)");
    expect(view.textContent).toContain("Harbour rumours");

    expand(view, "Plot steps (2)");
    expect(view.textContent).toContain("Raise the harbour chain");
    expect(view.textContent).toContain("Ring the drowned bell");

    expand(view, "Introduction (1)");
    expect(view.textContent).toContain(
      "The tide is coming in over the old road."
    );

    const pageLink = view.querySelector('a[href="/adventures/playset-1"]');
    expect(pageLink?.textContent).toContain("The Drowned Coast");
  });

  it("says nothing is here yet for empty kinds and a missing introduction", async () => {
    stubReads({ introduction: "", people: [] });
    const view = await renderPanel();

    expect(view.textContent).toContain("People (0)");
    expect(view.textContent).toContain("Introduction (0)");

    expand(view, "People (0)");
    expect(view.textContent).toContain("Nothing here yet.");

    expand(view, "Introduction (0)");
    expect(view.textContent).toContain("Nothing here yet.");
  });

  it("re-reads what the adventure holds when its refresh token moves", async () => {
    stubReads();
    const view = await renderPanel();
    expect(view.textContent).toContain("People (2)");

    // A proposal applied in the conversation lands a new person; the
    // page bumps the token and the panel reads the adventure afresh.
    stubReads({ people: ["Harbour master Ilse", "Old Tam", "Miri Tidewalker"] });
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <AdventureContentsPanel
            playsetId={"playset-1"}
            playsetName={"The Drowned Coast"}
            refreshToken={1}
          />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.textContent).toContain("People (3)");
    expand(view, "People (3)");
    expect(view.textContent).toContain("Miri Tidewalker");
  });
});
