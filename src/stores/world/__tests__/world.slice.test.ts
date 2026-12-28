import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorldSlice } from "../world.slice";

const createWorldMock = vi.hoisted(() => vi.fn());

vi.mock("api-calls/world/createWorld", () => ({
  createWorld: createWorldMock,
}));
vi.mock("api-calls/world/listenToUsersWorlds", () => ({
  listenToUsersWorlds: vi.fn(),
}));
vi.mock("api-calls/world/listenToWorld", () => ({
  listenToWorld: vi.fn(),
}));
vi.mock("api-calls/world/deleteWorld", () => ({
  deleteWorld: vi.fn(),
}));
vi.mock("api-calls/world/updateWorldGuide", () => ({
  updateWorldGuide: vi.fn(),
}));
vi.mock("../currentWorld/currentWorld.slice", () => ({
  createCurrentWorldSlice: () => ({}),
}));
vi.mock("functions/errorReference", () => ({ logError: vi.fn() }));
vi.mock("stores/currentUserIsGm", () => ({ currentUserIsGm: () => false }));

type TestState = {
  worlds: ReturnType<typeof createWorldSlice>;
  campaigns: {
    currentCampaign: { currentCampaign?: { rulesetId?: string } };
  };
  characters: {
    currentCharacter: { currentCharacter?: { rulesetId?: string } };
  };
  rules: {
    loadedRulesetId?: string;
    baseRuleset?: { _id: string; title: string };
  };
};

function createTestState(): TestState {
  const state = {
    campaigns: { currentCampaign: {} },
    characters: { currentCharacter: {} },
    rules: {},
  } as unknown as TestState;

  const set = (updater: (store: TestState) => void) => {
    updater(state);
  };

  state.worlds = createWorldSlice(
    set as never,
    (() => state) as never,
    undefined as never,
  );

  return state;
}

describe("createWorld", () => {
  beforeEach(() => {
    createWorldMock.mockReset();
    createWorldMock.mockResolvedValue("world-1");
  });

  it("takes the setting key from a Starforged campaign's profile", async () => {
    const state = createTestState();
    state.campaigns.currentCampaign.currentCampaign = {
      rulesetId: "starforged",
    };

    await state.worlds.createWorld();

    expect(createWorldMock).toHaveBeenCalledWith({
      name: "New World",
      settingKey: "the_forge",
    });
  });

  it("takes the setting key from a classic campaign's profile", async () => {
    const state = createTestState();
    state.campaigns.currentCampaign.currentCampaign = {
      rulesetId: "classic",
    };
    // The classic campaign's setting wins even when another ruleset is
    // the one currently loaded.
    state.rules.loadedRulesetId = "starforged";
    state.rules.baseRuleset = { _id: "starforged", title: "Starforged" };

    await state.worlds.createWorld();

    expect(createWorldMock).toHaveBeenCalledWith({
      name: "New World",
      settingKey: "ironlands",
    });
  });

  it("takes the Starforged setting key from a campaign under a copied Starforged ruleset", async () => {
    const state = createTestState();
    // A user copy's catalogue id is not its package's Datasworn id:
    // the campaign carries the copy's id, the loaded package carries
    // "starforged".
    const copyId = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
    state.campaigns.currentCampaign.currentCampaign = {
      rulesetId: copyId,
    };
    state.rules.loadedRulesetId = copyId;
    state.rules.baseRuleset = { _id: "starforged", title: "Starforged" };

    await state.worlds.createWorld();

    expect(createWorldMock).toHaveBeenCalledWith({
      name: "New World",
      settingKey: "the_forge",
    });
  });

  it("takes the classic setting key with no campaign or character, not the loaded ruleset's", async () => {
    const state = createTestState();
    // The worlds list page has neither context (decision #297's fixed
    // rule): the setting is classic even when Starforged is loaded.
    state.rules.loadedRulesetId = "starforged";
    state.rules.baseRuleset = { _id: "starforged", title: "Starforged" };

    await state.worlds.createWorld();

    expect(createWorldMock).toHaveBeenCalledWith({
      name: "New World",
      settingKey: "ironlands",
    });
  });

  it("takes the setting key from the creating character's profile without a campaign", async () => {
    const state = createTestState();
    state.characters.currentCharacter.currentCharacter = {
      rulesetId: "starforged",
    };

    await state.worlds.createWorld();

    expect(createWorldMock).toHaveBeenCalledWith({
      name: "New World",
      settingKey: "the_forge",
    });
  });
});
