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
const listPlaysetThreats = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const listPlaysetPictures = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const countPlaysetPictures = vi.hoisted(() => vi.fn().mockResolvedValue(0));
// The Story section reads the adventure's chapters and scenes (#838).
const listPlaysetChapters = vi.hoisted(() => vi.fn().mockResolvedValue([]));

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
// The Threats section loads the adventure's threats (#840).
vi.mock("api-calls/playsets/listPlaysetThreats", () => ({
  listPlaysetThreats,
}));
vi.mock("api-calls/playsets/deletePlaysetThreat", () => ({
  deletePlaysetThreat: vi.fn(),
}));
vi.mock("api-calls/playsets/listPlaysetChapters", () => ({
  listPlaysetChapters,
}));
vi.mock("api-calls/playsets/playsetPictures", () => ({
  listPlaysetPictures,
  countPlaysetPictures,
  PICTURE_KIND_CHIPS: [
    { value: "all", label: "All" },
    { value: "map", label: "Map" },
    { value: "portrait", label: "Portrait" },
    { value: "handout", label: "Handout" },
    { value: "lore", label: "Lore" },
    { value: "scene", label: "Scene" },
    { value: "other", label: "Other" },
  ],
  adventurePictureAdapter: () => ({ save: vi.fn() }),
  loadPicturePreview: vi.fn(),
  loadPictureFile: vi.fn(),
  updatePlaysetPicture: vi.fn(),
  deletePlaysetPicture: vi.fn(),
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => vi.fn().mockResolvedValue(undefined),
}));
// The suggested-ruleset picker reads the ruleset catalogue through
// this hook; these suites prove the sections, so the hook answers
// with the two built-in entries instead of the database.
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
    use_setting_truths: false,
    shared: false,
    archived_at: null,
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
  };
}

describe("PlaysetContent's new sections (#802)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    listPlaysetLocations.mockResolvedValue([]);
    listPlaysetNPCs.mockResolvedValue([]);
    listPlaysetLore.mockResolvedValue([]);
    listPlaysetRandomTables.mockResolvedValue([]);
    listPlaysetPlotSteps.mockResolvedValue([]);
    listPlaysetThreats.mockResolvedValue([]);
    listPlaysetChapters.mockResolvedValue([]);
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

  async function renderContent(isCreator: boolean) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={["/adventures/playset-1"]}>
            <PlaysetContent
              playset={playsetRow()}
              isCreator={isCreator}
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
    const nav = view.querySelector('nav[aria-label="Adventure sections"]');
    expect(nav).not.toBeNull();
    return [...nav!.querySelectorAll("button")];
  }

  it("lists the ten sections in order for the creator, each empty one saying so, with Threats and Pictures numbering their items", async () => {
    const view = await renderContent(true);

    const entries = sidebarButtons(view).map((b) =>
      b.textContent?.trim().replace(/\s+/g, " ")
    );
    expect(entries).toEqual([
      "Story 0",
      "Threats 0",
      "NPCs 0",
      "Locations 0",
      "Lore 0",
      "Random tables 0",
      "Handouts",
      "Pictures 0",
      "Source books",
      "Rules and filters",
    ]);

    for (const [heading, emptyText] of [
      ["Threats", "No threats yet."],
      ["Handouts", "No handouts yet."],
      ["Pictures", "No pictures yet."],
      ["Source books", "No source books yet."],
    ] as const) {
      const headings = [...view.querySelectorAll("h2")].filter(
        (h) => h.textContent?.trim() === heading
      );
      expect(headings).toHaveLength(1);
      expect(view.textContent).toContain(emptyText);
    }
  });

  it("choosing Pictures in the section list puts section=pictures in the address", async () => {
    const view = await renderContent(true);

    const pictures = sidebarButtons(view).find((b) =>
      b.textContent?.includes("Pictures")
    );
    expect(pictures).not.toBeUndefined();
    await act(async () => {
      pictures!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "?section=pictures"
    );
    expect(pictures!.getAttribute("aria-current")).toBe("true");
  });

  it("another signed-in user sees only the introduction, none of the new sections", async () => {
    const view = await renderContent(false);

    expect(
      view.querySelector('nav[aria-label="Adventure sections"]')
    ).toBeNull();
    expect(
      view.querySelector('nav[aria-label="Adventure section hub"]')
    ).toBeNull();
    const headings = [...view.querySelectorAll("h2")].map((h) =>
      h.textContent?.trim()
    );
    expect(headings).toEqual(["Introduction"]);
    expect(view.textContent).toContain("Welcome to the opening.");
    for (const emptyText of [
      "No threats yet.",
      "No handouts yet.",
      "No pictures yet.",
      "No source books yet.",
    ]) {
      expect(view.textContent).not.toContain(emptyText);
    }
  });
});
