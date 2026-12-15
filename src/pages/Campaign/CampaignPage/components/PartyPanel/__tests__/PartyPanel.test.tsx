/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type TestCharacter = {
  uid: string;
  name: string;
  isActive: boolean;
  stats: Record<string, number>;
};

type TestState = {
  rules: { stats: Record<string, { label: string }> };
  campaigns: {
    currentCampaign: {
      characters: { characterMap: Record<string, TestCharacter> };
    };
  };
};

const state: TestState = {
  rules: {
    stats: {
      edge: { label: "edge" },
      heart: { label: "heart" },
    },
  },
  campaigns: {
    currentCampaign: {
      characters: {
        characterMap: {},
      },
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { PartyPanel } from "../PartyPanel";

const theme = createTheme();

describe("PartyPanel (#345)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.rules.stats = {
      edge: { label: "edge" },
      heart: { label: "heart" },
    };
    state.campaigns.currentCampaign.characters.characterMap = {};
  });

  function renderPanel() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PartyPanel />
        </ThemeProvider>
      );
    });
    return container;
  }

  function cell(view: HTMLElement, characterId: string, statKey: string) {
    return view.querySelector<HTMLElement>(
      `[data-testid="party-cell-${characterId}-${statKey}"]`
    );
  }

  it("shows a row per active character, leaves retired ones out, and highlights the highest and tied values", () => {
    state.campaigns.currentCampaign.characters.characterMap = {
      alda: {
        uid: "player-1",
        name: "Alda",
        isActive: true,
        stats: { edge: 3, heart: 2 },
      },
      borin: {
        uid: "player-2",
        name: "Borin",
        isActive: true,
        stats: { edge: 2, heart: 2 },
      },
      retired: {
        uid: "player-1",
        name: "Old Alda",
        isActive: false,
        stats: { edge: 5, heart: 5 },
      },
    };

    const view = renderPanel();

    expect(view.textContent).toContain("Alda");
    expect(view.textContent).toContain("Borin");
    expect(view.textContent).not.toContain("Old Alda");

    // Edge 3 beats 2 (the retired 5 counts for nothing); heart ties.
    expect(cell(view, "alda", "edge")?.textContent).toBe("3");
    expect(cell(view, "alda", "edge")?.dataset.highest).toBe("true");
    expect(cell(view, "borin", "edge")?.dataset.highest).toBeUndefined();
    expect(cell(view, "alda", "heart")?.dataset.highest).toBe("true");
    expect(cell(view, "borin", "heart")?.dataset.highest).toBe("true");
  });

  it("takes its columns from the stats in the rules store", () => {
    state.rules.stats = {
      grit: { label: "Grit" },
      luck: { label: "Luck" },
    };
    state.campaigns.currentCampaign.characters.characterMap = {
      alda: {
        uid: "player-1",
        name: "Alda",
        isActive: true,
        stats: { grit: 4, luck: 1, edge: 5 },
      },
    };

    const view = renderPanel();

    expect(view.textContent).toContain("Grit");
    expect(view.textContent).toContain("Luck");
    expect(view.textContent).not.toContain("edge");
    expect(cell(view, "alda", "grit")?.textContent).toBe("4");
    expect(cell(view, "alda", "luck")?.textContent).toBe("1");
  });

  it("is read-only: a value is a plain cell, never a roll button", () => {
    state.rules.stats = { edge: { label: "edge" } };
    state.campaigns.currentCampaign.characters.characterMap = {
      alda: {
        uid: "player-1",
        name: "Alda",
        isActive: true,
        stats: { edge: 3 },
      },
    };

    const view = renderPanel();
    const value = cell(view, "alda", "edge");
    expect(value).not.toBeNull();
    expect(value?.closest("button")).toBeNull();
    expect(value?.tagName).toBe("TD");

    act(() => {
      value?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(cell(view, "alda", "edge")?.textContent).toBe("3");
    expect(view.querySelectorAll("button")).toHaveLength(0);
  });

  it("says so when the party is empty", () => {
    state.rules.stats = { edge: { label: "edge" } };
    state.campaigns.currentCampaign.characters.characterMap = {};

    const view = renderPanel();

    expect(view.textContent).toContain("No active characters");
    expect(view.querySelectorAll("tbody tr")).toHaveLength(0);
  });
});
