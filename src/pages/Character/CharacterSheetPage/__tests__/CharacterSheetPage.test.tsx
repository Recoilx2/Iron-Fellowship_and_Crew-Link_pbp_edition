/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("../hooks/useSyncStore", () => ({ useSyncStore: () => {} }));
vi.mock("components/shared/Layout", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("components/shared/EmptyState/EmptyState", () => ({
  EmptyState: () => null,
}));
vi.mock("components/shared/LinkComponent", () => ({
  LinkComponent: () => null,
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/SectionWithSidebar", () => ({
  SectionWithSidebar: () => <div>sheet-content-marker</div>,
}));
vi.mock("../components/Sidebar", () => ({
  Sidebar: () => null,
}));
vi.mock("../components/CharacterHeader", () => ({
  CharacterHeader: () => <div>sheet-content-marker</div>,
}));
vi.mock("../components/TabsSection", () => ({
  TabsSection: () => <div>sheet-content-marker</div>,
}));
vi.mock("../components/TracksSection", () => ({
  TracksSection: () => <div>sheet-content-marker</div>,
}));
vi.mock("../components/StatsSectionMobile", () => ({
  StatsSectionMobile: () => null,
}));
vi.mock("hooks/useIsMobile", () => ({ useIsMobile: () => false }));

type TestState = {
  characters: {
    loading: boolean;
    currentCharacter: {
      currentCharacter?: {
        name: string;
        rulesetId: string;
      };
    };
  };
  rules: {
    rulesetLoadError?: string;
    setRuleset: typeof setRuleset;
  };
};

const state: TestState = {
  characters: {
    loading: false,
    currentCharacter: {
      currentCharacter: {
        name: "Nova",
        rulesetId: "frontier",
      },
    },
  },
  rules: {
    rulesetLoadError:
      "Ruleset frontier (Frontier Ruleset) cannot be loaded: this ruleset's file is missing on the server",
    setRuleset,
  },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { CharacterSheetPage } from "../CharacterSheetPage";

const theme = createTheme();

describe("CharacterSheetPage ruleset load failure (#302)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.rules.rulesetLoadError =
      "Ruleset frontier (Frontier Ruleset) cannot be loaded: this ruleset's file is missing on the server";
    vi.clearAllMocks();
  });

  function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CharacterSheetPage />
        </ThemeProvider>
      );
    });
    return container;
  }

  it("shows the missing-file message instead of the sheet, and retries the character's ruleset", async () => {
    const view = renderPage();

    expect(view.textContent).toContain("file is missing on the server");
    expect(view.textContent).not.toContain("sheet-content-marker");

    const retry = Array.from(view.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Retry")
    );
    expect(retry).toBeDefined();
    await act(async () => {
      retry?.click();
    });

    expect(setRuleset).toHaveBeenCalledWith("frontier");
  });

  it("shows the sheet when its ruleset loaded", () => {
    state.rules.rulesetLoadError = undefined;

    const view = renderPage();

    expect(view.textContent).toContain("sheet-content-marker");
    expect(view.textContent).not.toContain("file is missing on the server");
  });
});
