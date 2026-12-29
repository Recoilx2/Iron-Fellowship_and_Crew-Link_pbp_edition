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
vi.mock("pages/Rulesets/RulesetsPage", () => ({
  Component: () => <div>rulesets-page</div>,
}));
vi.mock("pages/Playsets/PlaysetsPage", () => ({
  Component: () => <div>adventures-page</div>,
}));
vi.mock("pages/Playsets/PlaysetPage", () => ({
  Component: () => <div>adventure-page</div>,
}));
vi.mock("pages/Playsets/PlaysetBuilderPage", () => ({
  Component: () => <div>adventure-builder-page</div>,
}));
vi.mock("pages/Homebrew/HomebrewEditorPage", () => ({
  Component: () => <div>homebrew-editor-page</div>,
}));
vi.mock("pages/Homebrew/HomebrewEditorInvitationPage", () => ({
  Component: () => <div>homebrew-invitation-page</div>,
}));

import { appRoutes } from "./appRoutes";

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

  it("serves the Adventures page at /adventures, an adventure at /adventures/<id> and its builder at /adventures/<id>/builder (#730)", async () => {
    const list = await renderAt("/adventures");
    expect(list.router.state.location.pathname).toBe("/adventures");
    expect(list.view.textContent).toContain("adventures-page");

    const page = await renderAt("/adventures/abc-123");
    expect(page.router.state.location.pathname).toBe("/adventures/abc-123");
    expect(page.view.textContent).toContain("adventure-page");

    const builder = await renderAt("/adventures/abc-123/builder");
    expect(builder.router.state.location.pathname).toBe(
      "/adventures/abc-123/builder"
    );
    expect(builder.view.textContent).toContain("adventure-builder-page");
  });

  it("forwards /playsets to /adventures (#730)", async () => {
    const { view, router } = await renderAt("/playsets");

    expect(router.state.location.pathname).toBe("/adventures");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(view.textContent).toContain("adventures-page");
  });

  it("forwards /playsets/<id> to /adventures/<id>, keeping the query string and the hash (#730)", async () => {
    const { view, router } = await renderAt(
      "/playsets/abc-123?conversation=xyz#section-1"
    );

    expect(router.state.location.pathname).toBe("/adventures/abc-123");
    expect(router.state.location.search).toBe("?conversation=xyz");
    expect(router.state.location.hash).toBe("#section-1");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(view.textContent).toContain("adventure-page");
  });

  it("forwards /playsets/<id>/builder to /adventures/<id>/builder, keeping the query string and the hash (#730)", async () => {
    const { view, router } = await renderAt(
      "/playsets/abc-123/builder?conversation=abc#section-2"
    );

    expect(router.state.location.pathname).toBe("/adventures/abc-123/builder");
    expect(router.state.location.search).toBe("?conversation=abc");
    expect(router.state.location.hash).toBe("#section-2");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(view.textContent).toContain("adventure-builder-page");
  });

  it("still opens the editor invitation page at /homebrew/invite/<key>", async () => {
    const { view, router } = await renderAt("/homebrew/invite/invite-key-1");

    expect(router.state.location.pathname).toBe(
      "/homebrew/invite/invite-key-1"
    );
    expect(view.textContent).toContain("homebrew-invitation-page");
  });
});
