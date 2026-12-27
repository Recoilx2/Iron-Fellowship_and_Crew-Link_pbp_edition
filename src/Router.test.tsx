/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import {
  Outlet,
  RouterProvider,
  createMemoryRouter,
  createRoutesFromElements,
} from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The route table's own seam (#729): the app's real routes, mounted in a
// memory router, with everything the table pulls in besides the routes
// themselves stubbed at its module boundaries. The three pages the test
// navigates to are stubbed too, so the test proves which page each
// address opens without standing up a whole page.
vi.mock("api-calls/auth/getUser", () => ({
  getUser: vi.fn(async () => null),
}));
vi.mock("components/shared/Layout", () => ({
  Layout: () => <Outlet />,
}));
vi.mock("providers/HeadProvider", () => ({
  HeadProvider: (props: { children?: React.ReactNode }) => (
    <>{props.children}</>
  ),
}));
vi.mock("components/shared/ErrorRoute", () => ({
  ErrorRoute: () => <div>error-route</div>,
}));
vi.mock("stores/character/useListenToCharacters", () => ({
  useListenToCharacters: () => {},
}));
vi.mock("stores/campaign/useListenToCampaigns", () => ({
  useListenToCampaigns: () => {},
}));
vi.mock("stores/auth/useListenToAuth", () => ({
  useListenToAuth: () => {},
}));
vi.mock("stores/world/useListenToWorlds", () => ({
  useListenToWorlds: () => {},
}));
vi.mock("stores/settings/useListenToOracleSettings", () => ({
  useListenToOracleSettings: () => {},
}));
vi.mock("stores/accessibilitySettings/useListenToAccessibilitySettings", () => ({
  useListenToAccessibilitySettings: () => {},
}));
vi.mock("stores/homebrew/useListenToHomebrew", () => ({
  useListenToHomebrew: () => {},
}));
vi.mock("hooks/useSyncDataswornTree", () => ({
  useSyncDataswornTree: () => {},
}));
vi.mock("lib/staleChunkReload.lib", () => ({
  installStaleChunkReload: vi.fn(),
}));
vi.mock("pages/Rulesets/RulesetsPage", () => ({
  Component: () => <div>rulesets-page</div>,
}));
vi.mock("pages/Homebrew/HomebrewEditorPage", () => ({
  Component: () => <div>homebrew-editor-page</div>,
}));
vi.mock("pages/Homebrew/HomebrewEditorInvitationPage", () => ({
  Component: () => <div>homebrew-invitation-page</div>,
}));

import { appRoutes } from "./Router";

const theme = createTheme();

describe("the app route table (#729)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  async function renderAt(path: string) {
    const router = createMemoryRouter(createRoutesFromElements(appRoutes), {
      initialEntries: [path],
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ThemeProvider theme={theme}>
          <RouterProvider router={router} />
        </ThemeProvider>
      );
    });
    // Let the loaders, the redirect and the lazy page imports settle.
    for (let i = 0; i < 10; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    return { view: container, router };
  }

  it("forwards /homebrew to the Rulesets page at /rulesets, the retired list page stayed gone", async () => {
    const { view, router } = await renderAt("/homebrew");

    expect(router.state.location.pathname).toBe("/rulesets");
    expect(view.textContent).toContain("rulesets-page");
    expect(view.textContent).not.toContain("homebrew-editor-page");
  });

  it("still opens the expansion editor at /homebrew/<id>", async () => {
    const { view, router } = await renderAt("/homebrew/exp-1");

    expect(router.state.location.pathname).toBe("/homebrew/exp-1");
    expect(view.textContent).toContain("homebrew-editor-page");
  });

  it("still opens the editor invitation page at /homebrew/invite/<key>", async () => {
    const { view, router } = await renderAt("/homebrew/invite/invite-key-1");

    expect(router.state.location.pathname).toBe("/homebrew/invite/invite-key-1");
    expect(view.textContent).toContain("homebrew-invitation-page");
  });
});
