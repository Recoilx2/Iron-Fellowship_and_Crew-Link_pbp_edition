/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

// The campaign's Moves and Oracles floating buttons must not sit
// above a bottom bar that is no longer on the page, so they keep
// their normal offsets from the bottom edge.
vi.mock("components/features/charactersAndCampaigns/MoveDrawer", () => ({
  MoveDrawer: () => null,
}));
vi.mock("components/features/charactersAndCampaigns/OracleDrawer", () => ({
  OracleDrawer: () => null,
}));

import { CampaignMoveOracleButtons } from "../CampaignMoveOracleButtons";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no IntersectionObserver; stub it so a restored footer
// hook would render (and fail on the offset assertions) instead of
// crashing before them.
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof IntersectionObserver;

// Width-aware matchMedia stub (the ChatTab.test.tsx pattern): MUI
// answers useMediaQuery from the query string, so parsing the
// min/max width out of it simulates a 390 px phone viewport.
function mockViewport(width: number) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const minWidth = query.match(/min-width:\s*([\d.]+)px/);
      const maxWidth = query.match(/max-width:\s*([\d.]+)px/);
      let matches = true;
      if (minWidth) {
        matches = width >= parseFloat(minWidth[1]);
      } else if (maxWidth) {
        matches = width <= parseFloat(maxWidth[1]);
      }
      return {
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      };
    },
  });
}

function renderedCss(): string {
  return Array.from(document.querySelectorAll("style"))
    .map((style) => style.textContent ?? "")
    .join("\n");
}

describe("CampaignMoveOracleButtons", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    vi.clearAllMocks();
  });

  it("sits its normal offsets from the bottom edge on a phone, with no footer height added", () => {
    mockViewport(390);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={createTheme()}>
          <CampaignMoveOracleButtons showFabs={true} />
        </ThemeProvider>
      );
    });

    expect(
      container.querySelector('button[aria-label="Oracles"]')
    ).not.toBeNull();
    expect(
      Array.from(container.querySelectorAll("button")).some((button) =>
        button.textContent?.includes("Moves")
      )
    ).toBe(true);
    const css = renderedCss();
    expect(css).toContain("bottom:16px");
    expect(css).toContain("bottom:72px");
    expect(css).not.toContain("64px");
  });
});
