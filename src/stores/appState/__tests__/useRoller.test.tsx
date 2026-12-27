/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { createTheme, ThemeProvider } from "@mui/material";
import { IdParser } from "@datasworn-community/core";
import { starforged } from "@datasworn-community/starforged";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Dice pinned to 1s: the filter tests never depend on a real roll, and
// the control rolls need a deterministic landing row. Mocking this module
// also keeps the 3D dice (WebGL) out of jsdom.
const rollDice = vi.hoisted(() =>
  vi.fn(
    async (groups: Array<{ qty: number; sides: number; themeColor: string }>) =>
      groups.flatMap((group) => Array.from({ length: group.qty }, () => 1))
  )
);
vi.mock("stores/appState/rollers/rollDice", () => ({
  rollDice,
  markDiceUnavailable: vi.fn(),
}));

// The 3D-dice preference only chooses the animation, which these tests
// do not check; jsdom has no matchMedia for the real hook to read.
vi.mock("hooks/useHide3dDice", () => ({ useHide3dDice: () => true }));

interface TestCampaign {
  rulesetId?: string;
  contentFilter?: { presetId?: string; lines?: string[] };
}

interface TestState {
  auth: { uid: string };
  accessibilitySettings: { settings: { verboseRollResults: boolean } };
  appState: {
    announce: (message: string) => void;
    addRoll: (rollId: string, roll: unknown) => void;
  };
  gameLog: { addRoll: (args: unknown) => Promise<string> };
  characters: {
    currentCharacter: {
      currentCharacterId: string | null;
      currentCharacter: { momentum?: number } | null;
    };
  };
  campaigns: {
    currentCampaign: {
      currentCampaignId: string | null;
      currentCampaign: TestCampaign | null;
    };
    campaignMap: Record<string, TestCampaign>;
  };
  rules: {
    loadedRulesetId: string;
    baseRuleset: unknown;
    expansionPackages: unknown[];
  };
}

const state: TestState = {
  auth: { uid: "me" },
  accessibilitySettings: { settings: { verboseRollResults: false } },
  appState: { announce: vi.fn(), addRoll: vi.fn() },
  gameLog: { addRoll: vi.fn(async () => "roll-1") },
  characters: {
    currentCharacter: { currentCharacterId: null, currentCharacter: null },
  },
  campaigns: {
    currentCampaign: { currentCampaignId: null, currentCampaign: null },
    campaignMap: {},
  },
  rules: {
    loadedRulesetId: "starforged",
    baseRuleset: starforged,
    expansionPackages: [],
  },
};

// The state container is replaced, not the code under test: the real
// useRoller selectors, contentFilterPredicate and resolveOracleRoll run
// against this state.
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { useRoller } from "../useRoller";

type Roller = ReturnType<typeof useRoller>;

let roller: Roller | undefined;

function Probe({ campaignId }: { campaignId?: string }) {
  roller = useRoller(campaignId);
  return null;
}

function currentRoller(): Roller {
  if (!roller) {
    throw new Error("the probe did not render");
  }
  return roller;
}

// rollDie reads theme.palette.darkGrey.light for the die colour, a key
// the default MUI theme does not carry; the project's theme options
// also require fontFamilyTitle.
const theme = createTheme({
  palette: {
    darkGrey: { light: "#444444", main: "#333333", dark: "#222222" },
  },
  fontFamilyTitle: "'Bebas Neue', sans-serif",
});

function renderProbe(campaignId?: string): { root: Root; container: HTMLDivElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={theme}>
        <Probe campaignId={campaignId} />
      </ThemeProvider>
    );
  });
  return { root, container };
}

function unmountProbe(root: Root, container: HTMLDivElement) {
  act(() => root.unmount());
  container.remove();
  roller = undefined;
}

// The legacy id the shipped Starforged profile rolls for a character's
// given name (config/rulesetProfile.ts), which idMap resolves to
// oracle_rollable:starforged/character/name/given_name.
const GIVEN_NAME_ORACLE = "starforged/oracles/characters/name/given";

// The rule line from #681's reproduce: it hides every character name
// table, given and family name alike.
const NAME_HIDING_FILTER = {
  lines: ["!oracle_rollable:starforged/character/name/**"],
};

describe("useRoller with a campaign id override (#681)", () => {
  beforeEach(() => {
    IdParser.tree = { [starforged._id]: starforged };
    state.campaigns.currentCampaign = {
      currentCampaignId: null,
      currentCampaign: null,
    };
    state.campaigns.campaignMap = {};
    state.rules.loadedRulesetId = "starforged";
    state.rules.baseRuleset = starforged;
    state.rules.expansionPackages = [];
    rollDice.mockClear();
  });

  afterEach(() => {
    IdParser.tree = {};
    IdParser.datasworn = null;
  });

  it("rolls nothing for a name table the override campaign's filter hides", async () => {
    // The character create page opened from a campaign passes that
    // campaign's id down to useRoller (#681 bug 1). The roller must read
    // the content filter from campaignMap[campaignId] — with no current
    // campaign set, reading it from the current campaign instead would
    // find no filter and roll the hidden table.
    state.campaigns.campaignMap = {
      "campaign-1": {
        rulesetId: "starforged",
        contentFilter: NAME_HIDING_FILTER,
      },
    };

    const { root, container } = renderProbe("campaign-1");
    try {
      const roll = await currentRoller().rollOracleTable(
        GIVEN_NAME_ORACLE,
        false
      );
      expect(roll).toBeUndefined();
      // A hidden table never reaches the dice.
      expect(rollDice).not.toHaveBeenCalled();
    } finally {
      unmountProbe(root, container);
    }
  });

  it("rolls the name table when the override campaign's filter hides nothing", async () => {
    state.campaigns.campaignMap = {
      "campaign-1": { rulesetId: "starforged" },
    };

    const { root, container } = renderProbe("campaign-1");
    try {
      const roll = await currentRoller().rollOracleTable(
        GIVEN_NAME_ORACLE,
        false
      );
      expect(roll).toBeDefined();
      expect(roll?.oracleId).toBe(
        "oracle_rollable:starforged/character/name/given_name"
      );
      expect(typeof roll?.result).toBe("string");
      expect(roll?.result).not.toBe("");
      expect(rollDice).toHaveBeenCalled();
    } finally {
      unmountProbe(root, container);
    }
  });

  it("reads the filter from the override campaign, not the current campaign", async () => {
    // The current campaign hides the name tables; the override campaign
    // carries no filter. The override must win in both directions, or a
    // create page opened from one campaign would roll by another
    // campaign's filter.
    state.campaigns.currentCampaign = {
      currentCampaignId: "campaign-2",
      currentCampaign: {
        rulesetId: "starforged",
        contentFilter: NAME_HIDING_FILTER,
      },
    };
    state.campaigns.campaignMap = {
      "campaign-1": { rulesetId: "starforged" },
    };

    const withOverride = renderProbe("campaign-1");
    try {
      const roll = await currentRoller().rollOracleTable(
        GIVEN_NAME_ORACLE,
        false
      );
      expect(roll).toBeDefined();
    } finally {
      unmountProbe(withOverride.root, withOverride.container);
    }

    const withoutOverride = renderProbe();
    try {
      const roll = await currentRoller().rollOracleTable(
        GIVEN_NAME_ORACLE,
        false
      );
      expect(roll).toBeUndefined();
    } finally {
      unmountProbe(withoutOverride.root, withoutOverride.container);
    }
  });
});
