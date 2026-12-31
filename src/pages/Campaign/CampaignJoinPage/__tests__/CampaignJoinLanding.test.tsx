/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useEffect } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockGetCampaignApi = vi.hoisted(() => vi.fn());
const mockJoinCampaignApi = vi.hoisted(() => vi.fn());
const mockPreviewCampaignApi = vi.hoisted(() => vi.fn());

// The API boundary only: the real campaign slice (and the real zustand
// store) run the join -> read -> navigate flow.
vi.mock("api-calls/campaign/getCampaign", () => ({
  getCampaign: mockGetCampaignApi,
}));
vi.mock("api-calls/campaign/joinCampaign", () => ({
  joinCampaign: mockJoinCampaignApi,
}));
vi.mock("api-calls/campaign/previewCampaign", () => ({
  previewCampaign: mockPreviewCampaignApi,
}));
vi.mock("api-calls/campaign/createCampaign", () => ({
  createCampaign: vi.fn(),
}));
// The live campaign list never updates: its listener loaded an empty list
// and never delivers the joined campaign (#1295).
vi.mock("api-calls/campaign/listenToUsersCampaigns", () => ({
  listenToUsersCampaigns: vi.fn(() => () => {}),
}));
vi.mock("api-calls/profiles/getProfile", () => ({
  getProfile: vi.fn(async () => null),
}));

// CampaignPage's sync hook subscribes to live documents; the part this
// test needs is its setCurrentCampaignId effect, run by SyncCampaignPage
// below through the real store.
vi.mock("pages/Campaign/CampaignPage/hooks/useSyncStore", () => ({
  useSyncStore: () => {},
}));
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
vi.mock("components/shared/Layout/SectionWithSidebar", () => ({
  SectionWithSidebar: () => <div>campaign-content-marker</div>,
}));
vi.mock("components/shared/EmptyState/EmptyState", () => ({
  EmptyState: (props: {
    title?: string;
    message?: string | React.ReactNode;
    callToAction?: React.ReactNode;
  }) => (
    <div>
      <div>{props.title}</div>
      <div>{props.message}</div>
      {props.callToAction}
    </div>
  ),
}));
vi.mock("components/shared/EmptyState", () => ({
  EmptyState: (props: {
    title?: string;
    message?: string | React.ReactNode;
    callToAction?: React.ReactNode;
  }) => (
    <div>
      <div>{props.title}</div>
      <div>{props.message}</div>
      {props.callToAction}
    </div>
  ),
}));
vi.mock("components/shared/LinkComponent", () => ({
  LinkComponent: () => null,
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("hooks/useAppName", () => ({ useAppName: () => "TestApp" }));
vi.mock("hooks/useCampaignType", () => ({
  useCampaignType: () => ({
    showGuidedPlayerView: false,
    campaignType: "co-op",
  }),
}));
vi.mock("pages/Character/CharacterSheetPage/components/Sidebar", () => ({
  Sidebar: () => null,
}));
vi.mock("../../CampaignPage/components/CampaignContent", () => ({
  CampaignContent: () => <div>campaign-content-marker</div>,
}));
vi.mock("../../CampaignPage/components/CampaignSettingsMenu", () => ({
  CampaignSettingsMenu: () => null,
}));
vi.mock("../../CampaignPage/components/CampaignMoveOracleButtons", () => ({
  CampaignMoveOracleButtons: () => null,
}));
vi.mock("../../CampaignPage/components/InviteUsersDialog", () => ({
  InviteUsersDialog: () => null,
}));
vi.mock("../../CampaignPage/components/PartyPanel/PartyPanel", () => ({
  PartyPanel: () => null,
}));
vi.mock("../../CampaignPage/components/GMAssistant", () => ({
  GMAssistant: () => null,
  GMAssistantDockProvider: (props: { children?: React.ReactNode }) => (
    <>{props.children}</>
  ),
}));

import { CampaignJoinPage } from "../CampaignJoinPage";
import { CampaignPage } from "../../CampaignPage/CampaignPage";
import { useStore } from "stores/store";

const theme = createTheme();

function SyncCampaignPage() {
  const { campaignId } = useParams();
  const setCurrentCampaignId = useStore(
    (store) => store.campaigns.currentCampaign.setCurrentCampaignId
  );
  useEffect(() => {
    setCurrentCampaignId(campaignId);
  }, [campaignId, setCurrentCampaignId]);
  return <CampaignPage />;
}

describe("joining lands on the campaign page (#1295)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    mockPreviewCampaignApi.mockResolvedValue({
      id: "camp-1",
      name: "Test Campaign",
    });
    mockJoinCampaignApi.mockResolvedValue({ id: "camp-1" });
    mockGetCampaignApi.mockResolvedValue({
      name: "Test Campaign",
      users: ["user-1"],
      characters: [],
      gmIds: ["gm-1"],
      rulesetId: "classic",
    });
    // Loaded but empty live list, signed in, no campaign open.
    useStore.setState((store) => {
      store.auth.uid = "user-1";
      store.campaigns.campaignMap = {};
      store.campaigns.loading = false;
      store.campaigns.currentCampaign.currentCampaignId = undefined;
      store.campaigns.currentCampaign.currentCampaign = undefined;
      store.rules.rulesetLoadError = undefined;
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  it("shows the campaign's name past the grace period, never 'Campaign not Found', when the live list never updates", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={["/campaigns/camp-1/join"]}>
            <Routes>
              <Route
                path="/campaigns/:campaignId/join"
                element={<CampaignJoinPage />}
              />
              <Route
                path="/campaigns/:campaignId"
                element={<SyncCampaignPage />}
              />
            </Routes>
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const joinButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Join")
    ) as HTMLButtonElement | undefined;
    expect(joinButton).toBeDefined();

    await act(async () => {
      joinButton!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockJoinCampaignApi).toHaveBeenCalledTimes(1);
    expect(mockGetCampaignApi).toHaveBeenCalledWith("camp-1");

    // Advance past CampaignPage's 2 s sync grace: with the read campaign
    // seeded in the store, the page shows the campaign, not the empty state.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2200));
    });

    expect(container.textContent).toContain("Test Campaign");
    expect(container.textContent).toContain("campaign-content-marker");
    expect(container.textContent).not.toContain("Campaign not Found");
  });
});
