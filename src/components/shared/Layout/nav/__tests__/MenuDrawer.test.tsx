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

import { TopNav } from "../TopNav";

// Seam under test: the phone main menu (ticket #764, spec #707). Below the
// theme's sm breakpoint the top bar carries a "Main menu" button that opens
// a drawer listing the main-menu items; the drawer closes on choosing an
// item, on its close button, on a tap outside and on Escape, and focus
// returns to the menu button. Driven through the top bar's own DOM, the
// same seam a person uses.

const grey = {
  light: "#666",
  main: "#444",
  dark: "#222",
  contrastText: "#fff",
};
const theme = createTheme({
  palette: { darkGrey: grey },
  fontFamilyTitle: "serif",
});

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("the phone menu drawer", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.auth.status = AUTH_STATE.AUTHENTICATED;
  });

  function render(path = "/characters") {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[path]}>
            <TopNav />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
  }

  const menuButton = () =>
    Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.getAttribute("aria-label") === "Main menu"
    ) as HTMLButtonElement | undefined;

  // The drawer is portaled to the body, so it is queried there, not in
  // the render container.
  const drawer = () =>
    document.body.querySelector<HTMLElement>('nav[aria-label="Main menu"]');

  const drawerLinks = () =>
    Array.from(drawer()?.querySelectorAll("a") ?? []);

  const linkNamed = (name: string) =>
    drawerLinks().find((link) => link.textContent === name);

  function click(element: Element | null | undefined) {
    expect(element).toBeDefined();
    act(() => {
      (element as HTMLElement).click();
    });
  }

  // The drawer slides out before it unmounts, so a closed drawer leaves
  // the DOM only once its exit transition has finished.
  async function waitForDrawerGone() {
    await act(async () => {
      for (let i = 0; i < 40 && drawer(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
    expect(drawer()).toBeNull();
  }

  it("opens from the Main menu button and lists the signed-in items in order", () => {
    render();

    expect(drawer()).toBeNull();
    click(menuButton());

    expect(drawer()).not.toBeNull();
    expect(drawerLinks().map((link) => link.textContent)).toEqual([
      "Campaigns",
      "Characters",
      "Adventures",
      "Rulesets",
      "Rules",
      "Worlds",
    ]);
    expect(linkNamed("Rules")?.getAttribute("href")).toBe("/rules");
  });

  it("lists Log In and Sign Up when signed out", () => {
    state.auth.status = AUTH_STATE.UNAUTHENTICATED;
    render();

    click(menuButton());

    expect(drawerLinks().map((link) => link.textContent)).toEqual([
      "Log In",
      "Sign Up",
    ]);
  });

  it("closes on choosing an item, returning focus to the menu button", async () => {
    render();
    const button = menuButton();
    click(button);

    click(linkNamed("Rules"));

    await waitForDrawerGone();
    expect(document.activeElement).toBe(button);
  });

  it("closes on its close button, returning focus to the menu button", async () => {
    render();
    const button = menuButton();
    click(button);

    const closeButton = Array.from(
      drawer()?.querySelectorAll("button") ?? []
    ).find((candidate) => candidate.getAttribute("aria-label") === "Close menu");
    click(closeButton);

    await waitForDrawerGone();
    expect(document.activeElement).toBe(button);
  });

  it("closes on Escape, returning focus to the menu button", async () => {
    render();
    const button = menuButton();
    click(button);
    expect(drawer()).not.toBeNull();

    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    await waitForDrawerGone();
    expect(document.activeElement).toBe(button);
  });

  it("closes on a tap outside it, returning focus to the menu button", async () => {
    render();
    const button = menuButton();
    click(button);
    expect(drawer()).not.toBeNull();

    // The backdrop covers the page behind the drawer; a tap on it is a
    // tap outside the drawer.
    const backdrop = document.body.querySelector<HTMLElement>(".MuiBackdrop-root");
    click(backdrop);

    await waitForDrawerGone();
    expect(document.activeElement).toBe(button);
  });
});

/**
 * The phone bottom bar is deleted (ticket #764, spec #707): the phone main
 * menu is the drawer above, opened from the top bar's Main menu button.
 * These checks keep the bottom bar gone.
 */
describe("the phone bottom bar stays gone", () => {
  // vitest shims __dirname in both its node and jsdom environments.
  const here = __dirname;
  const srcRoot = join(here, "..", "..", "..", "..", "..");
  const thisFile = join(here, "MenuDrawer.test.tsx");

  const bottomNavFile = join(
    srcRoot,
    "components/shared/Layout/nav/BottomNav.tsx"
  );

  // A re-introduced bottom bar would be wired up by naming the deleted
  // component again: imported from its module or rendered as a JSX
  // element. The campaign screen's own phone tabs use MUI's
  // BottomNavigation, a different component that stays, so the pattern
  // excludes it.
  const forbiddenPattern = /BottomNav(?!igation)/;

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        return sourceFiles(path);
      }
      return /\.(ts|tsx)$/.test(entry) ? [path] : [];
    });
  }

  it("has no BottomNav component file", () => {
    expect(existsSync(bottomNavFile)).toBe(false);
  });

  it("is neither imported nor rendered anywhere else in src", () => {
    const offenders = sourceFiles(srcRoot)
      .filter((file) => file !== thisFile)
      .filter((file) => forbiddenPattern.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
