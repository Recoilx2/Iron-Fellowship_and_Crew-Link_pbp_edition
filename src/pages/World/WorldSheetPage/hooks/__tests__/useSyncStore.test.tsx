/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_STATE } from "stores/auth/auth.slice.type";
import { useSyncStore } from "../useSyncStore";

const store = vi.hoisted(() => ({
  setCurrentWorldId: vi.fn(),
  setRuleset: vi.fn(async () => {}),
  subscribePlotSteps: vi.fn(() => () => undefined),
  subscribeChapters: vi.fn(() => () => undefined),
  subscribeScenes: vi.fn(() => () => undefined),
  subscribeThreats: vi.fn(() => () => undefined),
  subscribeThreatGMDetails: vi.fn(() => () => undefined),
  getIsWorldGM: vi.fn(() => Promise.resolve(false)),
  state: {
    auth: { uid: "" as string, status: 0 as number },
    campaigns: {
      currentCampaign: { currentCampaign: undefined as unknown },
    },
    rules: { setRuleset: () => {} },
    worlds: {
      currentWorld: {
        currentWorldId: undefined as string | undefined,
        currentWorld: undefined as
          | { settingKey: string; ownerIds: string[] }
          | undefined,
        currentWorldPlotSteps: { subscribe: () => () => undefined },
        currentWorldChapters: { subscribe: () => () => undefined },
        currentWorldScenes: { subscribe: () => () => undefined },
        currentWorldThreats: {
          subscribe: () => () => undefined,
          subscribeToGMDetails: () => () => undefined,
        },
        setCurrentWorldId: () => {},
      },
    },
  },
}));

vi.mock("react-router-dom", () => ({
  useParams: () => ({ worldId: "world-1" }),
}));
vi.mock("stores/world/currentWorld/locations/useListenToLocations", () => ({
  useListenToLocations: () => {},
}));
vi.mock("stores/world/currentWorld/lore/useListenToLoreDocuments", () => ({
  useListenToLoreDocuments: () => {},
}));
vi.mock("stores/world/currentWorld/npcs/useListenToNPCs", () => ({
  useListenToNPCs: () => {},
}));
// useListenToPlotSteps stays real: the gating under test (#685) lives in
// it and in useSyncStore, and the store's subscribe below is the spy that
// proves whether the listener started.
vi.mock("api-calls/world/getIsWorldGM", () => ({
  getIsWorldGM: store.getIsWorldGM,
}));
vi.mock("stores/store", () => ({
  useStore: (selector: (state: typeof store.state) => unknown) =>
    selector(store.state),
}));

store.state.worlds.currentWorld.setCurrentWorldId = store.setCurrentWorldId;
store.state.rules.setRuleset = store.setRuleset;
store.state.worlds.currentWorld.currentWorldPlotSteps.subscribe =
  store.subscribePlotSteps;
store.state.worlds.currentWorld.currentWorldChapters.subscribe =
  store.subscribeChapters;
store.state.worlds.currentWorld.currentWorldScenes.subscribe =
  store.subscribeScenes;
store.state.worlds.currentWorld.currentWorldThreats.subscribe =
  store.subscribeThreats;
store.state.worlds.currentWorld.currentWorldThreats.subscribeToGMDetails =
  store.subscribeThreatGMDetails;

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function SyncProbe() {
  useSyncStore();
  return null;
}

async function renderProbe() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<SyncProbe />);
    // Flush the fetched GM check and the re-render it schedules.
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
  });
  return { root, container };
}

function unmountProbe(root: ReturnType<typeof createRoot>, container: HTMLElement) {
  act(() => root.unmount());
  container.remove();
}

/** A signed-in viewer of world-1, with the world document loaded. */
function signInViewer(uid: string, ownerIds: string[]) {
  store.state.auth.uid = uid;
  store.state.auth.status = AUTH_STATE.AUTHENTICATED;
  store.state.worlds.currentWorld.currentWorldId = "world-1";
  store.state.worlds.currentWorld.currentWorld = {
    settingKey: "classic",
    ownerIds,
  };
}

beforeEach(() => {
  store.setCurrentWorldId.mockClear();
  store.setRuleset.mockClear();
  store.subscribePlotSteps.mockClear();
  store.subscribeChapters.mockClear();
  store.subscribeScenes.mockClear();
  store.subscribeThreats.mockClear();
  store.subscribeThreatGMDetails.mockClear();
  store.getIsWorldGM.mockClear();
  store.getIsWorldGM.mockImplementation(() => Promise.resolve(false));
  store.state.auth.uid = "";
  store.state.auth.status = AUTH_STATE.LOADING;
  store.state.campaigns.currentCampaign.currentCampaign = undefined;
  store.state.worlds.currentWorld.currentWorldId = undefined;
  store.state.worlds.currentWorld.currentWorld = undefined;
});

describe("WorldSheetPage useSyncStore", () => {
  it("loads the profile matching the world's setting key", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    // A Starforged world on a page with no campaign uses the Starforged
    // profile (decision #297): the store loads its ruleset by setting key.
    store.state.worlds.currentWorld.currentWorld = {
      settingKey: "the_forge",
      ownerIds: [],
    };
    act(() => root.render(<SyncProbe />));
    expect(store.setRuleset).toHaveBeenCalledWith("starforged");

    store.setRuleset.mockClear();
    store.state.worlds.currentWorld.currentWorld = {
      settingKey: "ironlands",
      ownerIds: [],
    };
    act(() => root.render(<SyncProbe />));
    expect(store.setRuleset).toHaveBeenCalledWith("classic");

    act(() => root.unmount());
    container.remove();
  });

  it("never starts the plot steps listener for a player (#685)", async () => {
    signInViewer("player-1", ["owner-1"]);

    const { root, container } = await renderProbe();

    // The page still answers the GM question -- through the fetched
    // linked-campaign check -- but the answer starts no listener: no
    // denied GM-topic join and no reads of the GM-only table.
    expect(store.getIsWorldGM).toHaveBeenCalledWith("world-1", "player-1");
    expect(store.subscribePlotSteps).not.toHaveBeenCalled();

    unmountProbe(root, container);
  });

  it("starts the plot steps listener for the world's owner without the fetched check (#685)", async () => {
    signInViewer("owner-1", ["owner-1"]);

    const { root, container } = await renderProbe();

    expect(store.getIsWorldGM).not.toHaveBeenCalled();
    expect(store.subscribePlotSteps).toHaveBeenCalledWith("world-1");

    unmountProbe(root, container);
  });

  it("starts the plot steps listener for a linked-campaign GM once the fetched check lands (#685)", async () => {
    signInViewer("gm-1", ["owner-1"]);
    store.getIsWorldGM.mockImplementation(() => Promise.resolve(true));

    const { root, container } = await renderProbe();

    expect(store.getIsWorldGM).toHaveBeenCalledWith("world-1", "gm-1");
    expect(store.subscribePlotSteps).toHaveBeenCalledWith("world-1");

    unmountProbe(root, container);
  });

  it("starts the plot steps listener for a GM of the loaded campaign without the fetched check (#685)", async () => {
    signInViewer("gm-2", ["owner-1"]);
    store.state.campaigns.currentCampaign.currentCampaign = {
      worldId: "world-1",
      gmIds: ["gm-2"],
    };

    const { root, container } = await renderProbe();

    expect(store.getIsWorldGM).not.toHaveBeenCalled();
    expect(store.subscribePlotSteps).toHaveBeenCalledWith("world-1");

    unmountProbe(root, container);
  });

  it("starts the chapters and scenes listeners for a world GM (#826)", async () => {
    signInViewer("owner-1", ["owner-1"]);

    const { root, container } = await renderProbe();

    // Chapters and scenes are GM-only end to end, so the page follows
    // the same world-GM rule as the plot steps listener.
    expect(store.subscribeChapters).toHaveBeenCalledWith("world-1", true);
    expect(store.subscribeScenes).toHaveBeenCalledWith("world-1", true);

    unmountProbe(root, container);
  });

  it("never starts the chapters or scenes listeners for a player (#826)", async () => {
    signInViewer("player-1", ["owner-1"]);

    const { root, container } = await renderProbe();

    expect(store.getIsWorldGM).toHaveBeenCalledWith("world-1", "player-1");
    expect(store.subscribeChapters).not.toHaveBeenCalled();
    expect(store.subscribeScenes).not.toHaveBeenCalled();

    unmountProbe(root, container);
  });

  it("starts the chapters and scenes listeners for a linked-campaign GM once the fetched check lands (#826)", async () => {
    signInViewer("gm-1", ["owner-1"]);
    store.getIsWorldGM.mockImplementation(() => Promise.resolve(true));

    const { root, container } = await renderProbe();

    expect(store.subscribeChapters).toHaveBeenCalledWith("world-1", true);
    expect(store.subscribeScenes).toHaveBeenCalledWith("world-1", true);

    unmountProbe(root, container);
  });

  it("starts the threat details listener for a world GM (#880)", async () => {
    signInViewer("owner-1", ["owner-1"]);

    const { root, container } = await renderProbe();

    // A GM follows every threat, and the GM details that only they see.
    expect(store.subscribeThreats).toHaveBeenCalledWith("world-1", true);
    expect(store.subscribeThreatGMDetails).toHaveBeenCalledWith("world-1");

    unmountProbe(root, container);
  });

  it("starts the threat details listener for a linked-campaign GM once the fetched check lands (#880)", async () => {
    signInViewer("gm-1", ["owner-1"]);
    store.getIsWorldGM.mockImplementation(() => Promise.resolve(true));

    const { root, container } = await renderProbe();

    expect(store.subscribeThreats).toHaveBeenCalledWith("world-1", true);
    expect(store.subscribeThreatGMDetails).toHaveBeenCalledWith("world-1");

    unmountProbe(root, container);
  });

  it("follows a player's revealed threats without ever starting the threat details listener (#880)", async () => {
    signInViewer("player-1", ["owner-1"]);

    const { root, container } = await renderProbe();

    // A player follows the threats they may see, and never the GM
    // details: no denied GM-topic join and no reads of that table.
    expect(store.subscribeThreats).toHaveBeenCalledWith("world-1", false);
    expect(store.subscribeThreatGMDetails).not.toHaveBeenCalled();

    unmountProbe(root, container);
  });
});
