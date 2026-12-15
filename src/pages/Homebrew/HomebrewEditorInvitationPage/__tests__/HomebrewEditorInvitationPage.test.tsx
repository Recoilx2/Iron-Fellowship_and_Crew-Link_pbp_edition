/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));
const getHomebrewCollectionFromInviteUrl = vi.hoisted(() =>
  vi.fn(async () => "collection-1"),
);

vi.mock("react-router-dom", () => ({
  useParams: () => ({ editorInviteKey: "invite-1" }),
  useNavigate: () => vi.fn(),
}));
vi.mock(
  "api-calls/homebrew/editorFunction/getHomebrewCollectionFromInviteUrl",
  () => ({
    getHomebrewCollectionFromInviteUrl,
  }),
);
vi.mock("api-calls/homebrew/editorFunction/acceptEditorInvite", () => ({
  acceptEditorInvite: vi.fn(async () => true),
}));
vi.mock("stores/homebrew/useListenToHomebrewContent", () => ({
  useListenToHomebrewContent: () => {},
}));
vi.mock("providers/SnackbarProvider", () => ({
  useSnackbar: () => ({ success: vi.fn(), error: vi.fn() }),
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("components/shared/EmptyState", () => ({
  EmptyState: (props: { title?: string; message?: string }) => (
    <div>
      {props.title}
      {props.message}
    </div>
  ),
}));

type TestState = {
  homebrew: {
    collections: Record<
      string,
      { base?: { title: string; rulesetId: string } }
    >;
  };
  rules: {
    activeRulesetId: string;
    rulesetLoadError?: string;
    setRuleset: typeof setRuleset;
  };
};

const state: TestState = {
  homebrew: {
    collections: {
      "collection-1": {
        base: { title: "Frontier Homebrew", rulesetId: "starforged" },
      },
    },
  },
  rules: {
    activeRulesetId: "classic",
    setRuleset,
  },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { HomebrewEditorInvitationPage } from "../HomebrewEditorInvitationPage";

const theme = createTheme();

describe("HomebrewEditorInvitationPage (#304)", () => {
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

  async function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <HomebrewEditorInvitationPage />
        </ThemeProvider>,
      );
    });
    // Let the invite-url promise settle and the collection load.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  it("loads its collection's ruleset when it differs from the last one loaded", async () => {
    const view = await renderPage();

    expect(view.textContent).toContain("Frontier Homebrew");
    expect(setRuleset).toHaveBeenCalledTimes(1);
    expect(setRuleset).toHaveBeenCalledWith("starforged");
  });

  it("offers a retry when its collection's ruleset load fails, without blocking the invitation", async () => {
    setRuleset.mockImplementation(async () => {
      state.rules.activeRulesetId = "";
      state.rules.rulesetLoadError = "Unknown ruleset: starforged";
      throw new Error("Unknown ruleset: starforged");
    });

    const view = await renderPage();

    // The invitation itself needs no rules, so accepting it is not
    // gated on the load; the error offers a retry instead of the
    // page-reload-only banner.
    expect(view.textContent).toContain("Invitation to Edit");
    expect(view.textContent).toContain("Unknown ruleset: starforged");
    const retry = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Retry",
    ) as HTMLButtonElement | undefined;
    expect(retry).toBeDefined();
    expect(setRuleset).toHaveBeenCalledTimes(1);

    await act(async () => {
      retry?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(setRuleset).toHaveBeenCalledTimes(2);
    expect(setRuleset).toHaveBeenLastCalledWith("starforged");
  });

  it("does not reload when its collection's ruleset is already loaded", async () => {
    state.rules.activeRulesetId = "starforged";

    await renderPage();

    expect(setRuleset).not.toHaveBeenCalled();
  });
});
