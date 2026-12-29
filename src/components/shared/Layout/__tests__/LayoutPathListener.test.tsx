/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AUTH_STATE } from "stores/auth/auth.slice.type";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The listener's seam: the auth status it reacts to, through the store.
type TestState = { auth: { status: AUTH_STATE } };
const state: TestState = { auth: { status: AUTH_STATE.AUTHENTICATED } };
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { LayoutPathListener } from "../LayoutPathListener";

function CurrentPath() {
  const { pathname } = useLocation();
  return <div>{pathname}</div>;
}

describe("LayoutPathListener sign-in landing (#749)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.auth.status = AUTH_STATE.AUTHENTICATED;
  });

  function renderAt(path: string) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <MemoryRouter initialEntries={[path]}>
          <LayoutPathListener />
          <Routes>
            <Route path={"*"} element={<CurrentPath />} />
          </Routes>
        </MemoryRouter>
      );
    });
    return container;
  }

  it("opens / after signing in with no continue address", () => {
    const view = renderAt("/login");

    // The route's rendered path is the listener's navigation result.
    expect(view.textContent).toBe("/");
  });

  it("still opens the continue address when sign-in carried one", () => {
    const view = renderAt("/login?continue=/worlds");

    expect(view.textContent).toBe("/worlds");
  });

  it("leaves a signed-out visitor on an open page alone", () => {
    state.auth.status = AUTH_STATE.UNAUTHENTICATED;
    const view = renderAt("/login");

    expect(view.textContent).toBe("/login");
  });
});
