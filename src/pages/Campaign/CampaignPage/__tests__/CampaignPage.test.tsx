/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));
const campaignTypeInView = vi.hoisted(() => ({ value: "co-op" }));

vi.mock("../hooks/useSyncStore", () => ({ useSyncStore: () => {} }));
vi.mock("components/shared/Layout", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageHeader: (props: { label?: string; actions?: React.ReactNode }) => (
    <div>
      <h1>{props.label}</h1>
      {props.actions}
    </div>
  ),
}));
vi.mock("components/shared/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("components/shared/LinkComponent", () => ({
  LinkComponent: () => null,
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/SectionWithSidebar", () => ({
  SectionWithSidebar: () => <div>campaign-content-marker</div>,
}));
vi.mock("pages/Character/CharacterSheetPage/components/Sidebar", () => ({
  Sidebar: () => null,
}));
vi.mock("hooks/useCampaignType", () => ({
  useCampaignType: () => ({
    showGuidedPlayerView: false,
    campaignType: campaignTypeInView.value,
  }),
}));
vi.mock("../components/CampaignContent", () => ({
  CampaignContent: () => <div>campaign-content-marker</div>,
}));
vi.mock("../components/CampaignSettingsMenu", () => ({
  CampaignSettingsMenu: () => null,
}));
vi.mock("../components/CampaignMoveOracleButtons", () => ({
  CampaignMoveOracleButtons: () => null,
}));
vi.mock("../components/InviteUsersDialog", () => ({
  InviteUsersDialog: () => null,
}));
vi.mock("../components/GMAssistant", () => ({
  GMAssistant: () => null,
  GMAssistantDockProvider: (props: { children?: React.ReactNode }) => (
    <>{props.children}</>
  ),
}));

type TestState = {
  campaigns: {
    loading: boolean;
    currentCampaign: {
      currentCampaign?: {
        name: string;
        gmIds: string[];
        rulesetId: string;
      };
      updateCampaignGM: () => void;
    };
  };
  rules: {
    rulesetLoadError?: string;
    setRuleset: typeof setRuleset;
  };
  auth: { uid: string };
};

const state: TestState = {
  campaigns: {
    loading: false,
    currentCampaign: {
      currentCampaign: {
        name: "Frontier Campaign",
        gmIds: ["gm-1"],
        rulesetId: "frontier",
      },
      updateCampaignGM: () => {},
    },
  },
  rules: {
    rulesetLoadError:
      "Ruleset frontier (Frontier Ruleset) cannot be loaded: this ruleset's file is missing on the server",
    setRuleset,
  },
  auth: { uid: "me" },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { CampaignPage } from "../CampaignPage";

const theme = createTheme();

describe("CampaignPage ruleset load failure (#298)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.rules.rulesetLoadError =
      "Ruleset frontier (Frontier Ruleset) cannot be loaded: this ruleset's file is missing on the server";
    vi.clearAllMocks();
  });

  function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CampaignPage />
        </ThemeProvider>
      );
    });
    return container;
  }

  it("shows the missing-file message instead of the campaign, and retries its ruleset", async () => {
    const view = renderPage();

    expect(view.textContent).toContain("file is missing on the server");
    expect(view.textContent).not.toContain("campaign-content-marker");

    const retry = Array.from(view.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Retry")
    );
    expect(retry).toBeDefined();
    await act(async () => {
      retry?.click();
    });

    expect(setRuleset).toHaveBeenCalledWith("frontier");
  });

  it("shows the campaign when its ruleset loaded", () => {
    state.rules.rulesetLoadError = undefined;

    const view = renderPage();

    expect(view.textContent).toContain("campaign-content-marker");
    expect(view.textContent).not.toContain("file is missing on the server");
  });
});

// A member who is not a GM can never make themselves one: the roster
// accepts changes from GMs only (#699). So no campaign view may offer a
// "make me the Guide" control, however the campaign got to have no GM.
describe("CampaignPage with no GM on a guided campaign (#699)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    campaignTypeInView.value = "co-op";
    state.campaigns.currentCampaign.currentCampaign = {
      name: "Frontier Campaign",
      gmIds: ["gm-1"],
      rulesetId: "frontier",
    };
    state.rules.rulesetLoadError =
      "Ruleset frontier (Frontier Ruleset) cannot be loaded: this ruleset's file is missing on the server";
    vi.clearAllMocks();
  });

  it("offers no control that makes the signed-in member the Guide", () => {
    campaignTypeInView.value = "guided";
    state.rules.rulesetLoadError = undefined;
    state.campaigns.currentCampaign.currentCampaign = {
      name: "Guided Campaign",
      gmIds: [],
      rulesetId: "classic",
    };
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={createTheme()}>
          <CampaignPage />
        </ThemeProvider>
      );
    });

    expect(container.textContent).toContain("campaign-content-marker");
    const labels = Array.from(container.querySelectorAll("button")).map(
      (button) => button.textContent ?? ""
    );
    expect(labels.filter((label) => /guide|gm/i.test(label))).toEqual([]);
  });
});
