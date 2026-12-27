/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import { StatRollCard } from "./StatRollCard";
import { ROLL_RESULT, ROLL_TYPE, type StatRoll } from "types/DieRolls.type";

const theme = createTheme({
  fontFamilyTitle: "serif",
} as Parameters<typeof createTheme>[0]);

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const state = {
  rules: {
    loadedRulesetId: undefined as string | undefined,
    baseRuleset: undefined as { _id: string; title: string } | undefined,
    rulesetSettings: {} as Record<string, unknown>,
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

// Seam under test: the character card overlay's stat roll card. Its action
// total is capped at the loaded ruleset's `actionTotalCap` setting, the
// character's own ruleset the card page loads -- the same cap the sheet's
// roll card shows. A total of 12 (action 6 + modifier 3 + adds 3) reads
// against caps below.
function statRoll(overrides: Partial<StatRoll> = {}): StatRoll {
  return {
    type: ROLL_TYPE.STAT,
    rollLabel: "Edge",
    action: 6,
    modifier: 3,
    adds: 3,
    ...overrides,
    challenge1: 7,
    challenge2: 9,
    result: ROLL_RESULT.WEAK_HIT,
    timestamp: new Date("2026-12-14T12:00:00.000Z"),
    characterId: "kira",
    uid: "player-1",
    gmsOnly: false,
  };
}

describe("character card stat roll total", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    document.body.innerHTML = "";
    root = undefined;
    container = undefined;
    state.rules.loadedRulesetId = undefined;
    state.rules.baseRuleset = undefined;
    state.rules.rulesetSettings = {};
    vi.clearAllMocks();
  });

  function setRulesetCap(cap: number) {
    state.rules.loadedRulesetId = `cap-${cap}-ruleset`;
    state.rules.baseRuleset = { _id: `cap-${cap}-ruleset`, title: `Cap ${cap}` };
    state.rules.rulesetSettings = { actionTotalCap: cap };
  }

  function render(roll: StatRoll = statRoll()) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <StatRollCard roll={roll} />
        </ThemeProvider>,
      );
    });
    return container as HTMLDivElement;
  }

  it("stays at 12 under a cap-12 ruleset instead of the shipped 10", () => {
    setRulesetCap(12);

    const view = render();

    expect(view.textContent).toContain("12");
    expect(view.textContent).not.toContain("(Max)");
  });

  it("caps at 8 (Max) under a cap-8 ruleset", () => {
    setRulesetCap(8);

    const view = render();

    expect(view.textContent).toContain("8 (Max)");
    expect(view.textContent).not.toContain("12");
  });

  it("excludes a momentum-cancelled action die from the total", () => {
    // Action 6 cancelled, so the total is 0 + 3 + 3 = 6, not 12 capped at 10.
    const view = render(statRoll({ matchedNegativeMomentum: true }));

    expect(view.textContent).toContain("6");
    expect(view.textContent).not.toContain("10 (Max)");
    expect(view.textContent).not.toContain("12");
  });

  it("still caps at the shipped default 10 when no ruleset is loaded", () => {
    const view = render();

    expect(view.textContent).toContain("10 (Max)");
    expect(view.textContent).not.toContain("12");
  });
});
