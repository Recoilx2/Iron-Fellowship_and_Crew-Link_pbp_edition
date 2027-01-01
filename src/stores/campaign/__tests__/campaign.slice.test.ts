import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCampaignSlice } from "../campaign.slice";
import type { CampaignDocument } from "api-calls/campaign/_campaign.type";

const getCampaignApi = vi.hoisted(() => vi.fn());

vi.mock("api-calls/campaign/getCampaign", () => ({
  getCampaign: getCampaignApi,
}));
vi.mock("api-calls/campaign/listenToUsersCampaigns", () => ({
  listenToUsersCampaigns: vi.fn(),
}));
vi.mock("api-calls/campaign/createCampaign", () => ({
  createCampaign: vi.fn(),
}));
vi.mock("api-calls/campaign/joinCampaign", () => ({
  joinCampaign: vi.fn(),
}));
vi.mock("api-calls/campaign/previewCampaign", () => ({
  previewCampaign: vi.fn(),
}));
vi.mock("../currentCampaign/currentCampaign.slice", () => ({
  createCurrentCampaignSlice: (
    set: (updater: (store: TestState) => void) => void
  ) => ({
    currentCampaign: undefined,
    currentCampaignId: undefined,
    setCurrentCampaign: (campaign: CampaignDocument | undefined) => {
      set((store) => {
        store.campaigns.currentCampaign.currentCampaign = campaign;
      });
    },
    setCurrentCampaignId: (campaignId: string | undefined) => {
      set((store) => {
        store.campaigns.currentCampaign.currentCampaignId = campaignId;
        store.campaigns.currentCampaign.currentCampaign = campaignId
          ? store.campaigns.campaignMap[campaignId]
          : undefined;
      });
    },
    resetStore: () => {},
  }),
}));

type TestState = {
  campaigns: ReturnType<typeof createCampaignSlice>;
  auth: { uid?: string };
};

function createTestState(): TestState {
  const state = {
    auth: { uid: "user-1" },
  } as TestState;
  const set = (updater: (store: TestState) => void) => {
    updater(state);
  };
  state.campaigns = createCampaignSlice(
    set as never,
    (() => state) as never,
    undefined as never
  );
  // The default slice's map is one shared object; give each test its own.
  state.campaigns.campaignMap = {};
  return state;
}

const campaignDocument: CampaignDocument = {
  name: "Test Campaign",
  users: ["user-1"],
  characters: [],
  gmIds: [],
  rulesetId: "classic",
};

describe("campaign slice getCampaign (#1295)", () => {
  beforeEach(() => {
    getCampaignApi.mockReset();
    getCampaignApi.mockResolvedValue(campaignDocument);
  });

  it("leaves a campaign missing from the list in campaignMap after reading it", async () => {
    const state = createTestState();
    expect(state.campaigns.campaignMap["camp-1"]).toBeUndefined();

    const result = await state.campaigns.getCampaign("camp-1");

    expect(result).toEqual(campaignDocument);
    expect(getCampaignApi).toHaveBeenCalledWith("camp-1");
    expect(state.campaigns.campaignMap["camp-1"]).toEqual(campaignDocument);
  });

  it("returns a campaign already in the map without reading it again", async () => {
    const state = createTestState();
    state.campaigns.campaignMap["camp-1"] = campaignDocument;

    const result = await state.campaigns.getCampaign("camp-1");

    expect(result).toEqual(campaignDocument);
    expect(getCampaignApi).not.toHaveBeenCalled();
  });

  it("refreshes the open campaign when the read returns for the current campaign", async () => {
    const state = createTestState();
    state.campaigns.currentCampaign.setCurrentCampaignId("camp-1");

    await state.campaigns.getCampaign("camp-1");

    expect(state.campaigns.currentCampaign.currentCampaign).toEqual(
      campaignDocument
    );
    expect(state.campaigns.campaignMap["camp-1"]).toEqual(campaignDocument);
  });
});
