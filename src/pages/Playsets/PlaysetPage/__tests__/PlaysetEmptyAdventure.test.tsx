/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter, useLocation } from "react-router-dom";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

(
  globalThis as unknown as { APP_VERSION: string }
).APP_VERSION = "test";

const getPlaysetRow = vi.hoisted(() => vi.fn());
const updatePlayset = vi.hoisted(() => vi.fn());
const deletePlayset = vi.hoisted(() => vi.fn());
const listPlaysetLocations = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const deletePlaysetLocation = vi.hoisted(() => vi.fn());
const listPlaysetNPCs = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const deletePlaysetNPC = vi.hoisted(() => vi.fn());
const listPlaysetLore = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const deletePlaysetLore = vi.hoisted(() => vi.fn());
const listPlaysetRandomTables = vi.hoisted(() =>
  vi.fn().mockResolvedValue([])
);
const deletePlaysetRandomTable = vi.hoisted(() => vi.fn());
const listPlaysetPlotSteps = vi.hoisted(() =>
  vi.fn().mockResolvedValue([])
);
const deletePlaysetPlotStep = vi.hoisted(() => vi.fn());
const reorderPlaysetPlotSteps = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined)
);
// The Story section reads the adventure's chapters and scenes (#838).
const listPlaysetChapters = vi.hoisted(() =>
  vi.fn().mockResolvedValue([])
);
const navigate = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ playsetId: "playset-1" }),
    useNavigate: () => navigate,
  };
});
vi.mock("api-calls/playsets/getPlaysetRow", () => ({
  getPlaysetRow,
}));
vi.mock("api-calls/playsets/updatePlayset", () => ({
  updatePlayset,
}));
vi.mock("api-calls/playsets/deletePlayset", () => ({
  deletePlayset,
}));
vi.mock("api-calls/playsets/listPlaysetLocations", () => ({
  listPlaysetLocations,
}));
vi.mock("api-calls/playsets/deletePlaysetLocation", () => ({
  deletePlaysetLocation,
}));
vi.mock("api-calls/playsets/listPlaysetNPCs", () => ({
  listPlaysetNPCs,
}));
vi.mock("api-calls/playsets/deletePlaysetNPC", () => ({
  deletePlaysetNPC,
}));
vi.mock("api-calls/playsets/listPlaysetLore", () => ({
  listPlaysetLore,
}));
vi.mock("api-calls/playsets/deletePlaysetLore", () => ({
  deletePlaysetLore,
}));
vi.mock("api-calls/playsets/playsetRandomTables", () => ({
  listPlaysetRandomTables,
  deletePlaysetRandomTable,
}));
vi.mock("api-calls/playsets/playsetPlotSteps", () => ({
  listPlaysetPlotSteps,
  deletePlaysetPlotStep,
  reorderPlaysetPlotSteps,
}));
vi.mock("api-calls/playsets/listPlaysetChapters", () => ({
  listPlaysetChapters,
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => confirm,
}));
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
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: {
    label?: React.ReactNode;
    subLabel?: React.ReactNode;
    actions?: React.ReactNode;
    children?: React.ReactNode;
  }) =>
    props.children ? (
      <div>{props.children}</div>
    ) : (
      <div>
        <h1>{props.label}</h1>
        {props.subLabel}
        {props.actions}
      </div>
    ),
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: { children?: React.ReactNode; setup?: boolean }) => (
    <div data-setup={String(Boolean(props.setup))}>{props.children}</div>
  ),
}));
vi.mock("components/shared/RichTextEditor/MarkdownEditor", () => ({
  MarkdownEditor: (props: {
    label: string;
    content: string;
    onChange: (markdown: string) => void;
    onBlur: () => void;
  }) => (
    <textarea
      aria-label={props.label}
      value={props.content}
      onChange={(e) => props.onChange(e.target.value)}
      onBlur={props.onBlur}
    />
  ),
}));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => (
    <div>{props.markdown}</div>
  ),
}));

type TestState = {
  auth: { uid: string };
};

const state: TestState = {
  auth: { uid: "me" },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { PlaysetPage } from "../PlaysetPage";

const theme = createTheme();

const PANEL_TEXT =
  "This adventure is empty. Add a person, a place, a lore entry or a table, or write the introduction.";
const START_LINE =
  "Add something to this adventure before starting a campaign";

function playsetRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "playset-1",
    name: "The Drowned Coast",
    creator: "me",
    description: "A starter world.",
    introduction: "",
    content_filter: {},
    suggested_ruleset_id: null,
    use_setting_truths: false,
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

describe("PlaysetPage empty adventure (#748)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    listPlaysetLocations.mockResolvedValue([]);
    listPlaysetNPCs.mockResolvedValue([]);
    listPlaysetLore.mockResolvedValue([]);
    listPlaysetRandomTables.mockResolvedValue([]);
    listPlaysetPlotSteps.mockResolvedValue([]);
    reorderPlaysetPlotSteps.mockResolvedValue(undefined);
    listPlaysetChapters.mockResolvedValue([]);
    state.auth.uid = "me";
    confirm.mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function LocationProbe() {
    const location = useLocation();
    return (
      <div data-testid="location">
        {location.pathname}
        {location.search}
      </div>
    );
  }

  async function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <PlaysetPage />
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

  function buttonTexts(scope: HTMLElement): string[] {
    return [...scope.querySelectorAll("button")].map((b) =>
      (b.textContent ?? "").trim()
    );
  }

  function sectionAddNames(view: HTMLElement, sectionId: string): string[] {
    const panel = view.querySelector(`#${sectionId}`);
    if (!panel) {
      return [];
    }
    return buttonTexts(panel as HTMLElement).filter((text) =>
      text.startsWith("Add ")
    );
  }

  it("shows the creator the empty-state panel with Add person filled, hides the sections' Add buttons, and disables Start campaign with its line", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    expect(view.textContent).toContain(PANEL_TEXT);
    // Each Add name appears once on the page: in the panel, with the
    // sections' own Add buttons hidden while the panel shows.
    for (const name of [
      "Add person",
      "Add place",
      "Add lore entry",
      "Add table",
      "Write the introduction",
    ]) {
      expect(
        buttonTexts(view).filter((text) => text === name)
      ).toHaveLength(1);
    }
    expect(sectionAddNames(view, "playset-section-npcs")).toEqual([]);
    expect(sectionAddNames(view, "playset-section-locations")).toEqual([]);
    expect(sectionAddNames(view, "playset-section-lore")).toEqual([]);
    expect(sectionAddNames(view, "playset-section-tables")).toEqual([]);

    // Add person is the page's only filled button.
    const filled = [...view.querySelectorAll("button, a")].filter((b) =>
      b.className.includes("MuiButton-contained")
    );
    expect(filled).toHaveLength(1);
    expect(filled[0].textContent?.trim()).toBe("Add person");

    // Start campaign is disabled, with its line showing.
    expect(view.textContent).toContain(START_LINE);
    const start = [...view.querySelectorAll("button, a")].find(
      (b) =>
        b.getAttribute("aria-label") === "Start campaign" ||
        b.textContent?.trim() === "Start campaign"
    );
    expect(start).not.toBeUndefined();
    expect(start!.tagName).toBe("BUTTON");
    expect(start!.hasAttribute("disabled")).toBe(true);
  });

  it("shows another user no panel on the same empty adventure, with Start campaign as a link", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    expect(view.textContent).not.toContain(PANEL_TEXT);
    expect(view.textContent).not.toContain(START_LINE);
    const start = [...view.querySelectorAll("button, a")].find(
      (a) =>
        a.getAttribute("aria-label") === "Start campaign" ||
        a.textContent?.trim() === "Start campaign"
    );
    expect(start).not.toBeUndefined();
    expect(start!.tagName).toBe("A");
    expect(start!.getAttribute("href")).toBe(
      "/campaigns/new?adventure=playset-1"
    );
  });

  it("shows no panel once the adventure has only an introduction, and the sections' Add buttons are back", async () => {
    getPlaysetRow.mockResolvedValue(
      playsetRow({ introduction: "Welcome to the opening." })
    );

    const view = await renderPage();

    expect(view.textContent).not.toContain(PANEL_TEXT);
    expect(view.textContent).not.toContain(START_LINE);
    expect(sectionAddNames(view, "playset-section-npcs")).toEqual([
      "Add person",
    ]);
    expect(sectionAddNames(view, "playset-section-locations")).toEqual([
      "Add place",
    ]);
    expect(sectionAddNames(view, "playset-section-lore")).toEqual([
      "Add lore entry",
    ]);
    expect(sectionAddNames(view, "playset-section-tables")).toEqual([
      "Add table",
    ]);
    const start = [...view.querySelectorAll("button, a")].find(
      (a) =>
        a.getAttribute("aria-label") === "Start campaign" ||
        a.textContent?.trim() === "Start campaign"
    );
    expect(start).not.toBeUndefined();
    expect(start!.tagName).toBe("A");
  });

  it("opens each section's own form from the panel's Add buttons, and Write the introduction chooses the Story section", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const clickButton = async (
      scope: HTMLElement,
      text: string
    ): Promise<void> => {
      const button = [...scope.querySelectorAll("button")].find(
        (b) => (b.textContent ?? "").trim() === text
      ) as HTMLElement | undefined;
      expect(button).not.toBeUndefined();
      await act(async () => {
        button!.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    // Each panel Add button opens its section's one form (titled
    // for the kind), and Cancel closes it without saving.
    for (const title of [
      "Add person",
      "Add place",
      "Add lore entry",
      "Add table",
    ]) {
      await clickButton(view, title);
      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      expect(dialog!.textContent).toContain(title);
      await clickButton(dialog as HTMLElement, "Cancel");
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    }

    await clickButton(view, "Write the introduction");
    expect(view.querySelector("[data-testid='location']")?.textContent).toContain(
      "section=story"
    );
  });

  it("shows no panel once the adventure has an NPC, and Start campaign is the filled link again", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetNPCs.mockResolvedValue([
      {
        npc: {
          id: "npc-1",
          playset_id: "playset-1",
          name: "Miri",
          shared_with_players: false,
          voice: null,
          rank: null,
          image_filenames: [],
        },
        gmDetails: undefined,
        publicNote: undefined,
        gmOnlyNote: undefined,
      },
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain("Miri");
    expect(view.textContent).not.toContain(PANEL_TEXT);
    expect(sectionAddNames(view, "playset-section-npcs")).toEqual([
      "Add person",
    ]);
    const start = [...view.querySelectorAll("button, a")].find(
      (a) =>
        a.getAttribute("aria-label") === "Start campaign" ||
        a.textContent?.trim() === "Start campaign"
    );
    expect(start).not.toBeUndefined();
    expect(start!.tagName).toBe("A");
    expect(start!.className).toContain("MuiButton-contained");
  });
});
