/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { AUTH_STATE } from "stores/auth/auth.slice.type";

const state = {
  auth: {
    status: AUTH_STATE.AUTHENTICATED,
    updateUserDoc: () => {},
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));
vi.mock("hooks/useHide3dDice", () => ({ useHide3dDice: () => false }));
vi.mock("hooks/useIsMobile", () => ({ useIsMobile: () => false }));
vi.mock("providers/ThemeProvider", () => ({
  useToggleTheme: () => ({ themeType: "dark", toggleTheme: () => {} }),
}));
vi.mock("api-calls/auth/logout", () => ({ logout: vi.fn() }));
vi.mock("../AccessibilitySettingsDialog", () => ({
  AccessibilitySettingsDialog: () => null,
}));
vi.mock("components/shared/UserNameDialog", () => ({
  UserNameDialog: () => null,
}));

import { SettingsMenu } from "../SettingsMenu";

// Seam under test: the settings gear (ticket #750, spec #707). Opening
// it from its "User Settings" button lists the person's own settings;
// Rulesets and Adventures live in the main menu now, not here.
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

describe("the settings menu", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <SettingsMenu />
        </ThemeProvider>
      );
    });
  }

  it("keeps the person's settings and drops Rulesets and Playsets", () => {
    render();

    const gear = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.getAttribute("aria-label") === "User Settings"
    ) as HTMLButtonElement | undefined;
    expect(gear).toBeDefined();
    act(() => {
      gear?.click();
    });

    // The menu portals to the body, so items are searched there.
    const labels = Array.from(
      document.body.querySelectorAll('[role="menuitem"]')
    ).map((item) => item.textContent?.trim());
    expect(labels).toEqual([
      "Update Username",
      "Accessibility Settings",
      "Light Mode",
      "Hide Animated Dice",
      "Logout",
    ]);
  });
});
