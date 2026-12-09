/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listRulesetRows = vi.hoisted(() => vi.fn());
const getRulesetRow = vi.hoisted(() => vi.fn());

vi.mock("api-calls/rulesets/listRulesetRows", () => ({
  listRulesetRows,
}));
vi.mock("api-calls/rulesets/getRulesetRow", () => ({
  getRulesetRow,
}));
vi.mock("api-calls/rulesets/deleteRuleset", () => ({
  deleteRuleset: vi.fn(async () => "deleted"),
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
}));

type TestState = {
  auth: { uid: string };
  users: {
    userMap: Record<string, { doc?: { displayName: string } }>;
    loadUserDocuments: (ids: string[]) => void;
  };
};

const state: TestState = {
  auth: { uid: "me" },
  users: { userMap: {}, loadUserDocuments: () => {} },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { RulesetsPage } from "../RulesetsPage";

const theme = createTheme();

describe("RulesetsPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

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
          <RulesetsPage />
        </ThemeProvider>
      );
    });
    // Let the catalogue list promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  it("shows the failure state when the catalogue read through the rulesets data calls fails", async () => {
    listRulesetRows.mockRejectedValue(new Error("rulesets request failed: boom"));

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading your rulesets.");
    expect(listRulesetRows).toHaveBeenCalled();
  });
});
