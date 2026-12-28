/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

// The phone-at-top-of-page state: the old footer offset logic reports a
// visible 64 px footer. The floating button must not sit above a bar that
// is no longer on the page, so its bottom offset stays the normal one.
vi.mock("hooks/useFooterState", () => ({
  useFooterState: () => ({ isFooterVisible: true, footerHeight: 64 }),
}));

import { FooterFab } from "../FooterFab";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderedCss(): string {
  return Array.from(document.querySelectorAll("style"))
    .map((style) => style.textContent ?? "")
    .join("\n");
}

describe("FooterFab", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    vi.clearAllMocks();
  });

  it("sits its normal offset from the bottom edge, with no footer height added", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={createTheme()}>
          <FooterFab aria-label={"Create a Character"}>+</FooterFab>
        </ThemeProvider>
      );
    });

    expect(container.querySelector("button")).not.toBeNull();
    const css = renderedCss();
    expect(css).toContain("bottom:16px");
    expect(css).not.toContain("64px");
  });
});
