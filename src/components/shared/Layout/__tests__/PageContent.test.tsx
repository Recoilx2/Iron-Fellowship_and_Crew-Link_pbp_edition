/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PageContent } from "../PageContent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// jsdom has no matchMedia, which the frame's phone check reads.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }),
});

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

function mount(element: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  act(() => {
    root.render(<ThemeProvider theme={createTheme()}>{element}</ThemeProvider>);
  });
  return { root, container };
}

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

describe("PageContent setup flag", () => {
  it("puts setup-screen on the body while a flagged page is mounted and removes it on unmount", () => {
    const { root } = mount(<PageContent setup>Setup</PageContent>);
    expect(document.body.classList.contains("setup-screen")).toBe(true);

    act(() => root.unmount());
    mounted.pop();
    expect(document.body.classList.contains("setup-screen")).toBe(false);
  });

  it("never adds the class without the flag", () => {
    mount(<PageContent>Plain</PageContent>);
    mount(<PageContent isPaper>Paper</PageContent>);
    expect(document.body.classList.contains("setup-screen")).toBe(false);
  });

  it("keeps the class while another flagged page is still mounted", () => {
    const first = mount(<PageContent setup>One</PageContent>);
    mount(<PageContent setup>Two</PageContent>);

    act(() => first.root.unmount());
    mounted.shift();
    expect(document.body.classList.contains("setup-screen")).toBe(true);
  });

  it("drops the class when the flag is turned off on a mounted frame", () => {
    const { root } = mount(<PageContent setup>Setup</PageContent>);
    expect(document.body.classList.contains("setup-screen")).toBe(true);

    act(() => {
      root.render(
        <ThemeProvider theme={createTheme()}>
          <PageContent>Setup</PageContent>
        </ThemeProvider>
      );
    });
    expect(document.body.classList.contains("setup-screen")).toBe(false);
  });
});
