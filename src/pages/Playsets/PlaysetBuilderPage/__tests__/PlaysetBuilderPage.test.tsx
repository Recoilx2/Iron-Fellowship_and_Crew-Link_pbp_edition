/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const getPlaysetRow = vi.hoisted(() => vi.fn());
const listPlaysetBuilderDocuments = vi.hoisted(() => vi.fn());
const listBuilderConversations = vi.hoisted(() => vi.fn());
const fetchBuilderModels = vi.hoisted(() => vi.fn());
const fetchBuilderSettings = vi.hoisted(() => vi.fn());
const listPlaysetNPCs = vi.hoisted(() => vi.fn());
const listPlaysetLocations = vi.hoisted(() => vi.fn());
const listPlaysetLore = vi.hoisted(() => vi.fn());
const listPlaysetRandomTables = vi.hoisted(() => vi.fn());
const listPlaysetPlotSteps = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", () => ({
  useParams: () => ({ playsetId: "playset-1" }),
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
vi.mock("api-calls/playsets/getPlaysetRow", () => ({
  getPlaysetRow,
}));
// The documents area lists the playset's files on open; this suite
// proves the page's header, areas and creator gate, so the listing is
// a boundary stub (the area's own suite covers its behaviour).
vi.mock("api-calls/rulesets/builderDocuments", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/rulesets/builderDocuments")>();
  return {
    ...actual,
    listPlaysetBuilderDocuments,
    uploadPlaysetBuilderDocument: vi.fn(),
    removeBuilderDocument: vi.fn(),
    getBuilderDocumentImageUrl: vi.fn(),
  };
});
// The conversation area lists the creator's conversations on open
// and loads the model list and saved pick; this suite proves the
// page's header, areas and creator gate, so all are boundary stubs.
vi.mock("api-calls/builder/listBuilderConversations", () => ({
  listBuilderConversations,
}));
vi.mock("api-calls/builder/builderClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/builder/builderClient")>();
  return {
    ...actual,
    fetchBuilderModels,
  };
});
vi.mock("api-calls/builder/builderSettings", () => ({
  fetchBuilderSettings,
  saveBuilderSettings: vi.fn(),
}));
// The contents panel reads what the adventure holds on open; this
// suite proves the page's header, areas and creator gate, so the
// reads are empty boundary stubs (the panel's own suite covers
// its behaviour).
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
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: {
    label?: React.ReactNode;
    subLabel?: React.ReactNode;
  }) => (
    <div>
      {props.label}
      {props.subLabel}
    </div>
  ),
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: {
    children?: React.ReactNode;
    setup?: boolean;
  }) => <div data-setup={String(!!props.setup)}>{props.children}</div>,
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

import { PlaysetBuilderPage } from "../PlaysetBuilderPage";

const theme = createTheme();

function ownPlaysetRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "playset-1",
    name: "Sunken Vale",
    creator: "me",
    description: "",
    introduction: "",
    created_at: "2026-12-15T12:00:00.000Z",
    updated_at: "2026-12-15T12:00:00.000Z",
    ...overrides,
  };
}

// Seam under test: the builder page for a playset (#376) against the
// boundary reads it makes. The creator sees the playset header and
// the conversation and documents areas (#377) -- the ruleset page's
// ruleset view area does not show for a playset target -- and anyone
// else sees the plain creator-only message with no area.
describe("PlaysetBuilderPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.auth.uid = "me";
    vi.clearAllMocks();
  });

  async function renderPage() {
    listPlaysetBuilderDocuments.mockResolvedValue([]);
    listBuilderConversations.mockResolvedValue([]);
    fetchBuilderModels.mockResolvedValue({ endpointHost: null, models: [] });
    fetchBuilderSettings.mockResolvedValue(null);
    listPlaysetNPCs.mockResolvedValue([]);
    listPlaysetLocations.mockResolvedValue([]);
    listPlaysetLore.mockResolvedValue([]);
    listPlaysetRandomTables.mockResolvedValue([]);
    listPlaysetPlotSteps.mockResolvedValue([]);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetBuilderPage />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  it("shows the playset header, conversation area and documents area to the creator, and no ruleset view", async () => {
    getPlaysetRow.mockResolvedValue(ownPlaysetRow());

    const view = await renderPage();

    expect(getPlaysetRow).toHaveBeenCalledWith({ playsetId: "playset-1" });
    expect(listBuilderConversations).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(view.textContent).toContain("Builder");
    expect(view.textContent).toContain("Adventure: Sunken Vale");
    expect(view.textContent).not.toContain("Builder for a playset");
    const backLink = view.querySelector(
      'a[href="/adventures/playset-1"]'
    );
    expect(backLink?.textContent).toContain("Back to the adventure");
    expect(view.querySelector('[data-setup="true"]')).not.toBeNull();
    expect(view.textContent).toContain("Conversation");
    expect(listPlaysetBuilderDocuments).toHaveBeenCalledWith(
      "me",
      "playset-1"
    );
    expect(view.textContent).toContain("Documents");
    expect(view.textContent).toContain("Adventure contents");
    expect(view.textContent).toContain("People (0)");
    expect(view.textContent).not.toContain("Ruleset view");
    expect(view.textContent).not.toContain(
      "Only this adventure's creator can open its builder."
    );
  });

  it("refuses another signed-in user with the plain creator message", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(ownPlaysetRow());

    const view = await renderPage();

    expect(view.textContent).toContain(
      "Only this adventure's creator can open its builder."
    );
    expect(view.textContent).not.toContain("Conversation");
  });

  it("shows the error state when the row read fails, with no areas", async () => {
    getPlaysetRow.mockRejectedValue(new Error("playsets request failed: boom"));

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading this adventure.");
    expect(view.textContent).not.toContain("Conversation");
    expect(view.textContent).not.toContain(
      "Only this adventure's creator can open its builder."
    );
  });

  it("refuses anyone when the playset has no row", async () => {
    getPlaysetRow.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(view.textContent).toContain(
      "Only this adventure's creator can open its builder."
    );
  });
});
