/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import { DieRerollDialog } from "./DieRerollDialog";
import { ROLL_RESULT, ROLL_TYPE, type StatRoll } from "types/DieRolls.type";

function statRoll(overrides: Partial<StatRoll> = {}): StatRoll {
  return {
    type: ROLL_TYPE.STAT,
    rollLabel: "Edge",
    action: 8,
    modifier: 0,
    adds: 4,
    challenge1: 11,
    challenge2: 3,
    result: ROLL_RESULT.WEAK_HIT,
    timestamp: new Date("2026-11-13T12:00:00.000Z"),
    characterId: "kira",
    uid: "player-1",
    gmsOnly: false,
    matchedNegativeMomentum: false,
    ...overrides,
  };
}

const state = {
  appState: {
    screenReaderAnnouncement: undefined as string | undefined,
    screenReaderAnnouncementId: undefined as number | undefined,
  },
  auth: { uid: "player-1", userDoc: undefined },
  accessibilitySettings: { settings: { verboseRollResults: false } },
  characters: {
    currentCharacter: {
      currentCharacter: { momentum: 2 },
    },
  },
  gameLog: { updateRoll: vi.fn() },
  rules: {
    activeRulesetId: undefined as string | undefined,
    baseRuleset: undefined as { _id: string; title: string } | undefined,
    rulesetSettings: {} as Record<string, unknown>,
    oracleMaps: { oracleRollableMap: {} },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

const grey = { light: "#666", main: "#444", dark: "#222", contrastText: "#fff" };
const theme = createTheme({
  palette: { darkGrey: grey },
  fontFamilyTitle: "serif",
});

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the reroll dialog's Result, scored for the dice it shows.
// A reroll is scored through `scoreStatRoll` with the current ruleset (the
// store's rules `RollDisplay` also reads), so a cap-12 ruleset scores a total
// up to 12 while the shipped cap-10 rulesets score exactly as before.
describe("DieRerollDialog scoring", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    document.body.innerHTML = "";
    root = undefined;
    container = undefined;
    state.characters.currentCharacter.currentCharacter = { momentum: 2 };
    state.rules.activeRulesetId = undefined;
    state.rules.baseRuleset = undefined;
    state.rules.rulesetSettings = {};
    vi.clearAllMocks();
  });

  function setRulesetCap(cap: number) {
    state.rules.activeRulesetId = `cap-${cap}-ruleset`;
    state.rules.baseRuleset = { _id: `cap-${cap}-ruleset`, title: `Cap ${cap}` };
    state.rules.rulesetSettings = { actionTotalCap: cap };
  }

  function render(roll: StatRoll) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <DieRerollDialog
            open={true}
            handleClose={vi.fn()}
            rollId="roll-1"
            roll={roll}
          />
        </ThemeProvider>,
      );
    });
    return document.body;
  }

  it("scores a strong hit under a cap-12 ruleset: action 8 + adds 4 beats 11 and 3", () => {
    setRulesetCap(12);

    const view = render(statRoll());

    expect(view.textContent).toContain("8 + 4 = 12");
    expect(view.textContent).toContain("total 12");
    expect(view.textContent).toContain("Strong Hit");
    expect(view.textContent).not.toContain("Weak Hit");
  });

  it("still caps at 10 under a shipped cap-10 ruleset, scoring a weak hit", () => {
    setRulesetCap(10);

    const view = render(statRoll());

    expect(view.textContent).toContain("8 + 4 = 10 (Max)");
    expect(view.textContent).toContain("total 10, the maximum");
    expect(view.textContent).toContain("Weak Hit");
    expect(view.textContent).not.toContain("Strong Hit");
  });

  it("still cancels the action die on matched negative momentum under cap 10", () => {
    setRulesetCap(10);
    state.characters.currentCharacter.currentCharacter = { momentum: -3 };

    const view = render(
      statRoll({
        action: 3,
        adds: 0,
        challenge1: 4,
        challenge2: 5,
        result: ROLL_RESULT.HIT,
      }),
    );

    expect(view.textContent).toContain("cancelled by negative momentum");
    expect(view.textContent).toContain("total 0");
    expect(view.textContent).toContain("Miss");
    expect(view.textContent).toContain("Matched negative momentum");
    expect(view.textContent).not.toContain("Strong Hit");
    expect(view.textContent).not.toContain("Weak Hit");
  });
});
