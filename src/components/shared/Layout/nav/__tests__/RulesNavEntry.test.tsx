/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter } from "react-router-dom";
import { AUTH_STATE } from "stores/auth/auth.slice.type";

const state = { auth: { status: AUTH_STATE.AUTHENTICATED } };

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));
vi.mock("hooks/useAppName", () => ({ useAppName: () => "Iron Fellowship" }));
vi.mock("providers/ThemeProvider/useThemeValue", () => ({
  useThemeValue: () => "/icon.svg",
}));
vi.mock("../SettingsMenu", () => ({ SettingsMenu: () => null }));
vi.mock("../AppsMenu", () => ({ AppsMenu: () => null }));
vi.mock("../NavRailFlyouts", () => ({ NavRailFlyouts: () => null }));

import { NavRail } from "../NavRail";
import { MenuDrawer } from "../MenuDrawer";

const grey = {
  light: "#666",
  main: "#444",
  dark: "#222",
  contrastText: "#fff",
};
const theme = createTheme({ palette: { darkGrey: grey }, fontFamilyTitle: "serif" });

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("Rules navigation entry", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    state.auth.status = AUTH_STATE.AUTHENTICATED;
  });

  function render(node: React.ReactNode, path = "/characters") {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
        </ThemeProvider>
      );
    });
    return container;
  }

  // The drawer portals to the body, so links are searched there rather
  // than in the render container.
  function rulesLink() {
    return Array.from(document.body.querySelectorAll("a")).find(
      (link) => link.textContent === "Rules"
    );
  }

  it.each([
    ["the nav rail", <NavRail key="rail" />],
    [
      "the phone menu drawer",
      <MenuDrawer key="drawer" open onClose={() => {}} />,
    ],
  ])("%s links signed-in people to /rules", (_label, nav) => {
    render(nav);
    expect(rulesLink()?.getAttribute("href")).toBe("/rules");
  });

  it("marks Rules as the current page on /rules", () => {
    render(<NavRail />, "/rules");
    expect(rulesLink()?.getAttribute("aria-current")).toBe("page");
  });

  it.each(["/rules/", "/rules/anything"])(
    "keeps Rules as the current section on %s",
    (path) => {
      render(<NavRail />, path);
      expect(rulesLink()?.getAttribute("aria-current")).toBe("true");
    }
  );

  it.each([
    ["the nav rail", <NavRail key="rail" />],
    [
      "the phone menu drawer",
      <MenuDrawer key="drawer" open onClose={() => {}} />,
    ],
  ])("%s does not offer Rules when signed out", (_label, nav) => {
    state.auth.status = AUTH_STATE.UNAUTHENTICATED;
    render(nav);
    expect(rulesLink()).toBeUndefined();
  });
});
