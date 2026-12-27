/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import { ExampleStatsSection } from "../ExampleStatsSection";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme({
  palette: {
    darkGrey: { light: "#666", main: "#444", dark: "#222", contrastText: "#fff" },
  },
  fontFamilyTitle: "serif",
} as Parameters<typeof createTheme>[0]);

// Seam under test: the home page's "Try it out" example, rendered against
// the real store. On a fresh load no ruleset is loaded (the #296 startup
// load is gone), so pressing the Name field's oracle button must load the
// classic ruleset the example shows and roll a name into the field
// instead of clearing it (#522).
describe("ExampleStatsSection name oracle", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    document.body.innerHTML = "";
    root = undefined;
    container = undefined;
  });

  it("rolls a non-empty name on a fresh load, with no ruleset loaded", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ExampleStatsSection />
        </ThemeProvider>,
      );
    });

    const input = container.querySelector("input");
    expect(input).not.toBeNull();
    expect(input?.value).toBe("");

    // The Name field's oracle roll control carries the dice icon every
    // roll button carries; the stat readouts' own buttons do not.
    const oracleButton = container
      .querySelector('[data-testid="CasinoIcon"]')
      ?.closest("button");
    expect(oracleButton).not.toBeNull();
    await act(async () => {
      oracleButton?.click();
    });

    await vi.waitFor(() => {
      expect(input?.value.trim()).not.toBe("");
    });
  });
});
