/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useSyncStore } from "../useSyncStore";

const store = vi.hoisted(() => ({
  setCurrentWorldId: vi.fn(),
  setRuleset: vi.fn(async () => {}),
  state: {
    worlds: {
      currentWorld: {
        setCurrentWorldId: () => {},
        currentWorld: undefined as { settingKey: string } | undefined,
      },
    },
    rules: { setRuleset: () => {} },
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
vi.mock("stores/world/currentWorld/plotSteps/useListenToPlotSteps", () => ({
  useListenToPlotSteps: () => {},
}));
vi.mock("stores/store", () => ({
  useStore: (selector: (state: typeof store.state) => unknown) =>
    selector(store.state),
}));

store.state.worlds.currentWorld.setCurrentWorldId = store.setCurrentWorldId;
store.state.rules.setRuleset = store.setRuleset;

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function SyncProbe() {
  useSyncStore();
  return null;
}

describe("WorldSheetPage useSyncStore", () => {
  it("loads the profile matching the world's setting key", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    // A Starforged world on a page with no campaign uses the Starforged
    // profile (decision #297): the store loads its ruleset by setting key.
    store.state.worlds.currentWorld.currentWorld = {
      settingKey: "the_forge",
    };
    act(() => root.render(<SyncProbe />));
    expect(store.setRuleset).toHaveBeenCalledWith("starforged");

    store.setRuleset.mockClear();
    store.state.worlds.currentWorld.currentWorld = {
      settingKey: "ironlands",
    };
    act(() => root.render(<SyncProbe />));
    expect(store.setRuleset).toHaveBeenCalledWith("classic");

    act(() => root.unmount());
    container.remove();
  });
});
