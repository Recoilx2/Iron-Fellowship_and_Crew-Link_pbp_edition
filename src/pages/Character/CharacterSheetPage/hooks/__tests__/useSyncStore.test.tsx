/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("react-router-dom", () => ({
  useParams: () => ({ characterId: "char-1" }),
}));
vi.mock(
  "stores/campaign/currentCampaign/characters/useListenToCurrentCampaignCharacters",
  () => ({ useListenToCurrentCampaignCharacters: () => {} })
);
vi.mock(
  "stores/campaign/currentCampaign/tracks/useListenToCampaignTracks",
  () => ({ useListenToCampaignTracks: () => {} })
);
vi.mock(
  "stores/character/currentCharacter/assets/useListenToCurrentCharacterAssets",
  () => ({ useListenToCurrentCharacterAssets: () => {} })
);
vi.mock(
  "stores/character/currentCharacter/tracks/useListenToCharacterTracks",
  () => ({ useListenToCharacterTracks: () => {} })
);
vi.mock("stores/settings/useListenToSettings", () => ({
  useListenToSettings: () => {},
}));
vi.mock("stores/gameLog/useListenToLogs", () => ({
  useListenToLogs: () => {},
}));
vi.mock("stores/notes/useListenToNotes", () => ({
  useListenToNotes: () => {},
}));
vi.mock("stores/world/currentWorld/locations/useListenToLocations", () => ({
  useListenToLocations: () => {},
}));
vi.mock("stores/world/currentWorld/lore/useListenToLoreDocuments", () => ({
  useListenToLoreDocuments: () => {},
}));
vi.mock(
  "stores/world/currentWorld/randomTables/useListenToWorldRandomTables",
  () => ({
    useListenToWorldRandomTables: () => {},
  })
);
vi.mock("stores/world/currentWorld/npcs/useListenToNPCs", () => ({
  useListenToNPCs: () => {},
}));
vi.mock(
  "stores/campaign/currentCampaign/sharedAssets/useListenToSharedAssets",
  () => ({ useListenToSharedAssets: () => {} })
);
vi.mock("stores/homebrew/useListenToHomebrewContent", () => ({
  useListenToHomebrewContent: () => {},
}));
vi.mock("hooks/useListenToRulesetUpdates", () => ({
  useListenToRulesetUpdates: () => {},
}));
vi.mock("providers/ThemeProvider/useSyncTheme", () => ({
  useSyncTheme: () => {},
}));

type TestState = {
  characters: {
    currentCharacter: {
      resetStore: () => void;
      setCurrentCharacterId: (id?: string) => void;
      currentCharacter?: {
        campaignId?: string;
        worldId?: string;
        expansionIds?: string[];
        rulesetId?: string;
      };
    };
  };
  campaigns: {
    currentCampaign: {
      setCurrentCampaignId: (id?: string) => void;
      currentCampaign?: { expansionIds?: string[] };
    };
  };
  worlds: {
    currentWorld: { setCurrentWorldId: (id?: string) => void };
  };
  rules: { setRuleset: typeof setRuleset };
};

const noop = () => {};

const state: TestState = {
  characters: {
    currentCharacter: {
      resetStore: noop,
      setCurrentCharacterId: noop,
      currentCharacter: { rulesetId: "starforged" },
    },
  },
  campaigns: {
    currentCampaign: {
      setCurrentCampaignId: noop,
      currentCampaign: undefined,
    },
  },
  worlds: {
    currentWorld: { setCurrentWorldId: noop },
  },
  rules: { setRuleset },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { useSyncStore } from "../useSyncStore";

function SheetSyncProbe() {
  useSyncStore();
  return null;
}

describe("character sheet useSyncStore ruleset (#302)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.characters.currentCharacter.currentCharacter = {
      rulesetId: "starforged",
    };
    vi.clearAllMocks();
  });

  function renderProbe() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<SheetSyncProbe />);
    });
  }

  it("loads the character's own ruleset for its sheet", () => {
    renderProbe();

    expect(setRuleset).toHaveBeenCalledWith("starforged");
  });

  it("loads no ruleset for a character with none recorded yet", () => {
    state.characters.currentCharacter.currentCharacter = {};

    renderProbe();

    expect(setRuleset).not.toHaveBeenCalled();
  });
});
