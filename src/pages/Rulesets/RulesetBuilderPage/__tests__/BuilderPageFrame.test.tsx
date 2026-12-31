/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: {
    label?: React.ReactNode;
    subLabel?: React.ReactNode;
  }) => (
    <div>
      {props.label}
      {props.subLabel}
    </div>
  ),
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
}));

import {
  BuilderPageFrame,
  type BuilderPanelId,
} from "../BuilderPageFrame";

const theme = createTheme();

// Width-aware matchMedia stub (the AssetCardDialog.test.tsx pattern):
// MUI answers useMediaQuery from the query string, so the frame's
// phone check reads the width this sets.
function mockViewportWidth(width: number) {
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

// Seam under test: the builder page frame (#776). Below the sm
// breakpoint it holds the tab row -- Conversation, Documents,
// Earlier conversations, Contents -- shows one panel at a time
// (all panels stay mounted, so panel state survives a tab switch),
// and on desktop there are no tabs and every panel shows beside
// the conversation as before.
describe("BuilderPageFrame", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    vi.clearAllMocks();
  });

  // Whether the panel wrapper is actually shown: its computed
  // display is not "none" and it is not aria-hidden (#776 review).
  function panelVisibility(view: HTMLDivElement, panel: string): string {
    const found = view.querySelector(
      `[data-builder-panel="${panel}"]`
    );
    if (!found) {
      return "missing";
    }
    const shown =
      getComputedStyle(found).display !== "none" &&
      found.getAttribute("aria-hidden") !== "true";
    return shown ? "true" : "false";
  }

  function pressTab(view: HTMLDivElement, label: string) {
    const tab = Array.from(view.querySelectorAll('[role="tab"]')).find(
      (entry) => entry.textContent?.trim() === label
    );
    if (!tab) {
      throw new Error(`no tab labelled ${label}`);
    }
    act(() => {
      tab.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function renderFrame() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const view = container;
    function Harness() {
      const [activePanel, setActivePanel] =
        useState<BuilderPanelId>("conversation");
      const [ticks, setTicks] = useState(0);
      return (
        <BuilderPageFrame
          headTitle={"Builder"}
          headerLabel={"Builder"}
          status={"ready"}
          refusedText={"Refused."}
          failedText={"Failed."}
          activePanel={activePanel}
          onActivePanelChange={setActivePanel}
          panels={{
            conversation: <div>Conversation panel</div>,
            documents: (
              <button onClick={() => setTicks((previous) => previous + 1)}>
                {`Documents panel ticks ${ticks}`}
              </button>
            ),
            contents: <div>Contents panel</div>,
          }}
        />
      );
    }
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <Harness />
        </ThemeProvider>
      );
    });
    return view;
  }

  it("shows the four tabs at phone width with Conversation first and one panel at a time, keeping panels mounted (#776)", () => {
    mockViewportWidth(390);
    const view = renderFrame();

    const tabs = Array.from(view.querySelectorAll('[role="tab"]'));
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      "Conversation",
      "Documents",
      "Earlier conversations",
      "Contents",
    ]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(panelVisibility(view, "conversation")).toBe("true");
    expect(panelVisibility(view, "documents")).toBe("false");
    expect(panelVisibility(view, "contents")).toBe("false");

    pressTab(view, "Documents");
    expect(panelVisibility(view, "conversation")).toBe("false");
    expect(panelVisibility(view, "documents")).toBe("true");

    // Tick the documents panel, leave it and come back: the panel
    // stayed mounted, so its state is still there.
    const tickButton = Array.from(view.querySelectorAll("button")).find(
      (entry) => entry.textContent?.includes("Documents panel ticks")
    );
    act(() => {
      tickButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(view.textContent).toContain("Documents panel ticks 1");
    pressTab(view, "Contents");
    expect(panelVisibility(view, "contents")).toBe("true");
    expect(panelVisibility(view, "documents")).toBe("false");
    pressTab(view, "Documents");
    expect(view.textContent).toContain("Documents panel ticks 1");

    // The Earlier conversations tab shows the conversation panel
    // (the conversation area's earlier view lives there, #776).
    pressTab(view, "Earlier conversations");
    expect(panelVisibility(view, "conversation")).toBe("true");
    expect(panelVisibility(view, "documents")).toBe("false");
    const earlierTab = Array.from(
      view.querySelectorAll('[role="tab"]')
    ).find((entry) => entry.textContent?.trim() === "Earlier conversations");
    expect(earlierTab?.getAttribute("aria-selected")).toBe("true");
  });

  it("shows no tabs at desktop width and every panel beside the conversation (#776)", () => {
    mockViewportWidth(1440);
    const view = renderFrame();

    expect(view.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(panelVisibility(view, "conversation")).toBe("true");
    expect(panelVisibility(view, "documents")).toBe("true");
    expect(panelVisibility(view, "contents")).toBe("true");
    expect(view.textContent).toContain("Conversation panel");
    expect(view.textContent).toContain("Contents panel");
  });
});
