/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter } from "react-router-dom";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The page's seam: whether a signed-in person is looking at it, through
// the store. The campaigns home it hands / to when signed in is stubbed
// at its module boundary, so this test proves which screen / opens.
type TestState = {
  auth: { user?: { uid: string; displayName: string | null } };
};
const state: TestState = { auth: { user: undefined } };
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));
vi.mock("components/shared/Layout", () => ({
  PageHeader: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
}));
vi.mock("../ExampleStatsSection", () => ({ ExampleStatsSection: () => null }));
vi.mock("../ExampleSupplySection", () => ({
  ExampleSupplySection: () => null,
}));
vi.mock("../ExampleTrackSection", () => ({ ExampleTrackSection: () => null }));
vi.mock("../Licensing", () => ({ Licensing: () => null }));
vi.mock("pages/Campaign/CampaignSelectPage/CampaignSelectPage", () => ({
  CampaignSelectPage: () => <div>campaigns-home-marker</div>,
}));

import { HomePage } from "../HomePage";

const theme = createTheme({
  fontFamilyTitle: "serif",
} as Parameters<typeof createTheme>[0]);

describe("HomePage signed out (#749)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.auth.user = undefined;
  });

  function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <HomePage />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    return container;
  }

  it("keeps its Welcome heading and says GM, never Guide", () => {
    const view = renderPage();

    const heading = view.querySelector("h1")?.textContent ?? "";
    expect(heading).toMatch(/^Welcome to .+/);
    const text = view.textContent ?? "";
    expect(text).toContain("GM");
    expect(text.toLowerCase()).not.toContain("guide");
    expect(text).not.toContain("campaigns-home-marker");
  });

  it("mentions the setup path in the owner's words: campaigns, adventures and rulesets", () => {
    const view = renderPage();

    const text = (view.textContent ?? "").toLowerCase();
    expect(text).toContain("campaign");
    expect(text).toContain("adventure");
    expect(text).toContain("ruleset");
  });

  it("opens the campaigns home at / when signed in", () => {
    state.auth.user = { uid: "rowan-id", displayName: "Rowan" };
    const view = renderPage();

    expect(view.textContent).toContain("campaigns-home-marker");
    expect(view.querySelector("h1")?.textContent ?? "").not.toContain(
      "Welcome to"
    );
  });
});
