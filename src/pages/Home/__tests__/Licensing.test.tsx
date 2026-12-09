/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { Licensing } from "../Licensing";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme({
  fontFamilyTitle: "serif",
} as Parameters<typeof createTheme>[0]);

describe("Licensing", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  it("shows the Ironsworn and Starforged attributions", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <Licensing />
        </ThemeProvider>
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Ironsworn");
    expect(text).toContain("Ironsworn: Starforged");
    expect(text).toContain("Shawn Tomkin");
    const links = Array.from(container.querySelectorAll("a")).map((link) =>
      link.getAttribute("href")
    );
    expect(links).toContain("https://www.ironswornrpg.com");
    expect(links).toContain(
      "https://creativecommons.org/licenses/by-nc-sa/4.0/"
    );
  });
});
