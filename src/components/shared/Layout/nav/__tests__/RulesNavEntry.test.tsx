/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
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

  // The main menu's order and set (ticket #750, spec #707): Campaigns
  // first, then Characters, Adventures and Rulesets, then Rules and
  // Worlds; the Homebrew item is gone. The rail and the phone drawer
  // read the same shared list, so both are checked.
  const MAIN_MENU_ORDER = [
    "Campaigns",
    "Characters",
    "Adventures",
    "Rulesets",
    "Rules",
    "Worlds",
  ];

  it("the nav rail lists the main-menu items in order", () => {
    const rendered = render(<NavRail />);
    const labels = Array.from(rendered.querySelectorAll("a"))
      .map((link) => link.textContent?.trim())
      .filter((text) => text);
    expect(labels).toEqual(MAIN_MENU_ORDER);
  });

  it("the phone menu drawer lists the main-menu items in the same order", () => {
    render(<MenuDrawer open onClose={() => {}} />);
    const labels = Array.from(document.body.querySelectorAll("a"))
      .map((link) => link.textContent?.trim())
      .filter((text) => text);
    expect(labels).toEqual(MAIN_MENU_ORDER);
  });
});

/**
 * The Homebrew item and its flyout are gone (ticket #750, spec #707):
 * its address forwards to Rulesets, where expansions are listed. These
 * checks keep the flyout deleted and unreferenced.
 */
describe("the Homebrew flyout stays gone", () => {
  // vitest shims __dirname in both its node and jsdom environments.
  const here = __dirname;
  const srcRoot = join(here, "..", "..", "..", "..", "..");
  const thisFile = join(here, "RulesNavEntry.test.tsx");
  const homebrewMenuFile = join(
    srcRoot,
    "components/shared/Layout/nav/NavRailFlyouts/HomebrewMenu.tsx"
  );

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        return sourceFiles(path);
      }
      return /\.(ts|tsx)$/.test(entry) ? [path] : [];
    });
  }

  it("has no HomebrewMenu component file", () => {
    expect(existsSync(homebrewMenuFile)).toBe(false);
  });

  it("is neither imported nor rendered anywhere else in src", () => {
    const offenders = sourceFiles(srcRoot)
      .filter((file) => file !== thisFile)
      .filter((file) => readFileSync(file, "utf8").includes("HomebrewMenu"));
    expect(offenders).toEqual([]);
  });
});
