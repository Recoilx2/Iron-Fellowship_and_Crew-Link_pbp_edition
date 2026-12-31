/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("react-router-dom", () => ({
  Link: (props: { children?: React.ReactNode; to?: string }) => (
    <a href={props.to}>{props.children}</a>
  ),
  useParams: () => ({ homebrewId: "collection-1" }),
  useSearchParams: () => [new URLSearchParams()],
}));
vi.mock("stores/homebrew/useListenToHomebrewContent", () => ({
  useListenToHomebrewContent: () => {},
}));
vi.mock("api-calls/homebrew/addHomebrewViewer", () => ({
  addHomebrewViewer: vi.fn(async () => {}),
}));
vi.mock("providers/SnackbarProvider", () => ({
  useSnackbar: () => ({ success: vi.fn() }),
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("components/shared/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("components/shared/StyledTabs", () => ({
  StyledTabs: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  StyledTab: (props: { label?: string }) => <button>{props.label}</button>,
}));
vi.mock("../AboutSection", () => ({
  AboutSection: () => <div>about-marker</div>,
}));
vi.mock("../RulesSection", () => ({
  RulesSection: () => <div>rules-marker</div>,
}));
vi.mock("../MovesSection", () => ({
  MovesSection: () => <div>moves-marker</div>,
}));
vi.mock("../OracleSection", () => ({
  OracleSection: () => <div>oracles-marker</div>,
}));
vi.mock("../AssetsSection", () => ({
  AssetsSection: () => <div>assets-marker</div>,
}));

type TestState = {
  homebrew: {
    loading: boolean;
    collections: Record<
      string,
      {
        base?: {
          title: string;
          rulesetId: string;
          editors: string[];
          viewers: string[];
          creator: string;
        };
      }
    >;
  };
  auth: { user?: { uid: string } };
  rules: {
    loadedRulesetId: string;
    rulesetLoadError?: string;
    setRuleset: typeof setRuleset;
  };
};

const state: TestState = {
  homebrew: {
    loading: false,
    collections: {
      "collection-1": {
        base: {
          title: "Frontier Homebrew",
          rulesetId: "starforged",
          editors: ["user-1"],
          viewers: [],
          creator: "user-1",
        },
      },
    },
  },
  auth: { user: { uid: "user-1" } },
  rules: {
    loadedRulesetId: "classic",
    setRuleset,
  },
};
vi.mock("stores/store", () => ({
  // The real store also takes an equality function; the mock ignores it.
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { HomebrewEditorPage } from "../HomebrewEditorPage";

const theme = createTheme();

describe("HomebrewEditorPage (#304)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    setRuleset.mockResolvedValue(undefined);
    state.rules.rulesetLoadError = undefined;
    state.rules.loadedRulesetId = "classic";
    state.homebrew.collections["collection-1"]!.base!.rulesetId = "starforged";
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <HomebrewEditorPage />
        </ThemeProvider>,
      );
    });
    return container;
  }

  function rerenderPage() {
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <HomebrewEditorPage />
        </ThemeProvider>,
      );
    });
  }

  function retryButton(): HTMLButtonElement | undefined {
    return Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Retry",
    ) as HTMLButtonElement | undefined;
  }

  it("loads its collection's ruleset when it differs from the last one loaded", () => {
    const view = renderPage();

    expect(view.textContent).toContain("Frontier Homebrew");
    expect(setRuleset).toHaveBeenCalledTimes(1);
    expect(setRuleset).toHaveBeenCalledWith("starforged");
  });

  it("does not retry its collection's ruleset on every render when the load fails", async () => {
    // Like the real store, a failed load clears the loaded id, so the
    // differs check alone would retry each render without the guard.
    setRuleset.mockImplementation(async () => {
      state.rules.loadedRulesetId = "";
      throw new Error("Unknown ruleset: starforged");
    });

    renderPage();
    // Let the failed load settle and the failure guard re-render.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // Force the re-render the real store's cleared id would produce on
    // the next snapshot: without the guard the differs check retries
    // here, with it the failed id stops the retry.
    rerenderPage();

    expect(setRuleset).toHaveBeenCalledTimes(1);
    expect(setRuleset).toHaveBeenCalledWith("starforged");
  });

  it("does not render its sections while its collection's ruleset is still loading", () => {
    // The store still holds classic and the mock load does not update
    // it, so the collection's ruleset is still awaiting its load: no
    // section may build against the wrong ruleset's maps.
    const view = renderPage();

    expect(setRuleset).toHaveBeenCalledWith("starforged");
    expect(view.textContent).toContain("Loading this collection’s ruleset");
    expect(view.textContent).not.toContain("about-marker");
    expect(view.textContent).toContain("Frontier Homebrew");
  });

  it("shows its collection's ruleset load error instead of its sections when the load fails", async () => {
    setRuleset.mockImplementation(async () => {
      state.rules.loadedRulesetId = "";
      state.rules.rulesetLoadError =
        "Ruleset starforged cannot be loaded: this ruleset's file is missing on the server";
      throw new Error("Unknown ruleset: starforged");
    });

    const view = renderPage();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.textContent).toContain(
      "Ruleset starforged cannot be loaded",
    );
    expect(view.textContent).not.toContain("about-marker");
    expect(view.textContent).toContain("Frontier Homebrew");
    expect(retryButton()).toBeDefined();
  });

  it("loads its collection's ruleset again from the load error's retry button", async () => {
    let calls = 0;
    setRuleset.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        state.rules.loadedRulesetId = "";
        state.rules.rulesetLoadError = "Unknown ruleset: starforged";
        throw new Error("Unknown ruleset: starforged");
      }
      state.rules.loadedRulesetId = "starforged";
      state.rules.rulesetLoadError = undefined;
    });

    const view = renderPage();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(retryButton()).toBeDefined();

    await act(async () => {
      retryButton()?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // The mock store does not notify on its own: re-render as its
    // snapshot would reach the page.
    rerenderPage();

    expect(setRuleset).toHaveBeenCalledTimes(2);
    expect(setRuleset).toHaveBeenLastCalledWith("starforged");
    expect(view.textContent).toContain("about-marker");
  });

  it("does not reload when its collection's ruleset is already loaded", () => {
    state.rules.loadedRulesetId = "starforged";

    renderPage();

    expect(setRuleset).not.toHaveBeenCalled();
  });

  it("shows a back link to the Rulesets page at the top of the page (#729)", () => {
    const view = renderPage();

    const backLink = Array.from(view.querySelectorAll("a")).find(
      (candidate) => candidate.textContent === "Rulesets"
    );
    expect(backLink).toBeDefined();
    expect(backLink?.getAttribute("href")).toBe("/rulesets");
  });
});
