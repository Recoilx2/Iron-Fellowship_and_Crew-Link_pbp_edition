/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));
const createCharacter = vi.hoisted(() =>
  vi.fn(async () => "character-1")
);

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams("campaignId=campaign-1")],
}));
vi.mock("hooks/useAppName", () => ({ useAppName: () => "Iron Fellowship" }));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("../hooks/useSyncHomebrewContent", () => ({
  useSyncHomebrewContent: () => {},
}));
vi.mock("../components/CharacterDetails", () => ({
  CharacterDetails: () => null,
}));
vi.mock("../components/ExpansionsAndHomebrew", () => ({
  ExpansionsAndHomebrew: () => null,
}));
vi.mock("../components/Stats", () => ({ Stats: () => null }));
vi.mock("../components/Assets", () => ({ Assets: () => null }));
vi.mock("api-calls/campaign/addCharacterToCampaign", () => ({
  addCharacterToCampaign: vi.fn(async () => {}),
}));

type TestState = {
  auth: { uid: string };
  rules: {
    stats: Record<string, { label: string }>;
    activeRulesetId: string;
    setRuleset: typeof setRuleset;
  };
  characters: { createCharacter: typeof createCharacter };
  campaigns: {
    campaignMap: Record<string, { rulesetId: string }>;
  };
};

const state: TestState = {
  auth: { uid: "me" },
  rules: {
    stats: { edge: { label: "edge" } },
    activeRulesetId: "classic",
    setRuleset,
  },
  characters: { createCharacter },
  campaigns: {
    campaignMap: { "campaign-1": { rulesetId: "starforged" } },
  },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { CharacterCreatePageContent } from "../CharacterCreatePageContent";

const theme = createTheme();

describe("CharacterCreatePageContent in a campaign", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  it("loads the campaign's ruleset into the store before building the character", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CharacterCreatePageContent />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(setRuleset).toHaveBeenCalledWith("starforged");
  });
});
