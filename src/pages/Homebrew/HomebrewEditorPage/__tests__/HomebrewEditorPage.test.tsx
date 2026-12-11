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
  Link: (props: { children?: React.ReactNode }) => <a>{props.children}</a>,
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
    activeRulesetId: string;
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
    activeRulesetId: "classic",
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
    state.rules.activeRulesetId = "classic";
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
      state.rules.activeRulesetId = "";
      throw new Error("Unknown ruleset: starforged");
    });

    renderPage();
    // Let the failed load settle and the failure guard re-render.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(setRuleset).toHaveBeenCalledTimes(1);
    expect(setRuleset).toHaveBeenCalledWith("starforged");
  });

  it("shows its collection's ruleset load error instead of failing silently", () => {
    state.rules.rulesetLoadError =
      "Ruleset starforged cannot be loaded: this ruleset's file is missing on the server";

    const view = renderPage();

    expect(view.textContent).toContain(
      "Ruleset starforged cannot be loaded",
    );
    expect(view.textContent).toContain("Frontier Homebrew");
  });

  it("does not reload when its collection's ruleset is already loaded", () => {
    state.rules.activeRulesetId = "starforged";

    renderPage();

    expect(setRuleset).not.toHaveBeenCalled();
  });
});
