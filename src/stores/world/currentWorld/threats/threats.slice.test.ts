import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorldSlice } from "stores/world/world.slice";
import type { WorldThreatRow } from "stores/world/currentWorld/threats/listenToWorldThreats";
import type { WorldThreatGMDetailsRow } from "stores/world/currentWorld/threats/listenToWorldThreatGMDetails";
import { sortedThreats } from "stores/world/currentWorld/threats/sortedThreats";

/**
 * The current world store's threats slice (#880): the slice loads the
 * world's threats through its listener and keeps them in order, a GM's
 * slice holds every row with its GM details, and a player's slice holds
 * only the rows their listener delivers — revealed ones, never a
 * threat's GM details.
 */

const threatsListener = vi.hoisted(() => ({
  onChange: undefined as ((threats: WorldThreatRow[]) => void) | undefined,
  isGM: undefined as boolean | undefined,
  unsubscribe: vi.fn(),
}));

vi.mock(
  "stores/world/currentWorld/threats/listenToWorldThreats",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("stores/world/currentWorld/threats/listenToWorldThreats")
    >()),
    listenToWorldThreats: vi.fn(
      (
        _worldId: string,
        onChange: (threats: WorldThreatRow[]) => void,
        _onError?: (error: unknown) => void,
        isGM = false
      ) => {
        threatsListener.onChange = onChange;
        threatsListener.isGM = isGM;
        return threatsListener.unsubscribe;
      }
    ),
  })
);

const detailsListener = vi.hoisted(() => ({
  onChange: undefined as
    | ((details: WorldThreatGMDetailsRow[]) => void)
    | undefined,
  unsubscribe: vi.fn(),
}));

vi.mock(
  "stores/world/currentWorld/threats/listenToWorldThreatGMDetails",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import(
        "stores/world/currentWorld/threats/listenToWorldThreatGMDetails"
      )
    >()),
    listenToWorldThreatGMDetails: vi.fn(
      (
        _worldId: string,
        onChange: (details: WorldThreatGMDetailsRow[]) => void
      ) => {
        detailsListener.onChange = onChange;
        return detailsListener.unsubscribe;
      }
    ),
  })
);

type TestState = {
  worlds: ReturnType<typeof createWorldSlice>;
  rules: { rebuildRules: () => void };
  auth: { uid: string };
};

function threat(
  id: string,
  name: string,
  sortOrder: number,
  overrides: Partial<WorldThreatRow> = {}
): WorldThreatRow {
  return {
    id,
    world_id: "world-1",
    name,
    rank: "dangerous",
    menace_ticks: 0,
    description: "",
    picture_ids: [],
    shared_with_players: false,
    sort_order: sortOrder,
    status: "active",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function details(
  threatId: string,
  goal: string | null,
  whenFull: string | null = null
): WorldThreatGMDetailsRow {
  return {
    threat_id: threatId,
    goal,
    when_full: whenFull,
    notes: null,
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function createTestState() {
  const state = {
    auth: { uid: "gm-1" },
    rules: { rebuildRules: vi.fn() },
    campaigns: { currentCampaign: { currentCampaign: undefined } },
  } as unknown as TestState;
  const set = (updater: (store: TestState) => void) => {
    updater(state);
  };
  state.worlds = createWorldSlice(
    set as never,
    (() => state) as never,
    undefined as never
  );
  return state;
}

describe("current-world threats (#880)", () => {
  beforeEach(() => {
    threatsListener.onChange = undefined;
    threatsListener.isGM = undefined;
    threatsListener.unsubscribe.mockClear();
    detailsListener.onChange = undefined;
    detailsListener.unsubscribe.mockClear();
  });

  it("loads a world GM's threats with their details, applies an insert, an update, a hide and a delete, and clears them when the world changes", () => {
    const state = createTestState();
    state.worlds.currentWorld.setCurrentWorldId("world-1");

    const unsubscribeThreats =
      state.worlds.currentWorld.currentWorldThreats.subscribe("world-1", true);
    const unsubscribeDetails =
      state.worlds.currentWorld.currentWorldThreats.subscribeToGMDetails(
        "world-1"
      );
    // Every row reaches a world GM, so the listener binds the GM topics.
    expect(threatsListener.isGM).toBe(true);
    expect(threatsListener.onChange).toBeDefined();
    expect(detailsListener.onChange).toBeDefined();

    // The first snapshot fills the threats and their GM details.
    const choir = threat("threat-1", "The Drowned Choir", 1, {
      shared_with_players: true,
    });
    threatsListener.onChange!([choir]);
    detailsListener.onChange!([details("threat-1", "Drown the harbour")]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldThreats.threatMap)
    ).toEqual(["threat-1"]);
    expect(
      state.worlds.currentWorld.currentWorldThreats.threatGMDetailsMap[
        "threat-1"
      ].goal
    ).toBe("Drown the harbour");

    // An insert arrives without a reload.
    const court = threat("threat-2", "The Ember Court", 2);
    threatsListener.onChange!([choir, court]);
    expect(
      Object.keys(
        state.worlds.currentWorld.currentWorldThreats.threatMap
      ).sort()
    ).toEqual(["threat-1", "threat-2"]);

    // A co-GM's menace change and a details edit both show at once.
    threatsListener.onChange!([{ ...choir, menace_ticks: 12 }, court]);
    detailsListener.onChange!([
      details("threat-1", "Drown the harbour", "The harbour floods"),
    ]);
    expect(
      state.worlds.currentWorld.currentWorldThreats.threatMap["threat-1"]
        .menace_ticks
    ).toBe(12);
    expect(
      state.worlds.currentWorld.currentWorldThreats.threatGMDetailsMap[
        "threat-1"
      ].when_full
    ).toBe("The harbour floods");

    // A threat hidden again stays in a GM's slice, marked hidden.
    threatsListener.onChange!([
      { ...choir, menace_ticks: 12, shared_with_players: false },
      court,
    ]);
    expect(
      state.worlds.currentWorld.currentWorldThreats.threatMap["threat-1"]
        .shared_with_players
    ).toBe(false);

    // A delete drops the row, and the database drops its details with it.
    threatsListener.onChange!([court]);
    detailsListener.onChange!([]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldThreats.threatMap)
    ).toEqual(["threat-2"]);
    expect(
      state.worlds.currentWorld.currentWorldThreats.threatGMDetailsMap
    ).toEqual({});

    // Changing the world clears the threats and their details.
    state.worlds.currentWorld.setCurrentWorldId("world-2");
    expect(state.worlds.currentWorld.currentWorldThreats.threatMap).toEqual({});
    expect(
      state.worlds.currentWorld.currentWorldThreats.threatGMDetailsMap
    ).toEqual({});

    unsubscribeThreats();
    unsubscribeDetails();
    expect(threatsListener.unsubscribe).toHaveBeenCalled();
    expect(detailsListener.unsubscribe).toHaveBeenCalled();
  });

  it("keeps threats in order: the stored order, then the older one, then the id", () => {
    const state = createTestState();
    state.worlds.currentWorld.setCurrentWorldId("world-1");
    state.worlds.currentWorld.currentWorldThreats.subscribe("world-1", true);

    // The rows arrive out of order, and two share a sort order.
    threatsListener.onChange!([
      threat("threat-3", "The Pale Auditor", 2),
      threat("threat-1", "The Ember Court", 1, {
        created_at: "2026-01-02T00:00:00.000Z",
      }),
      threat("threat-2", "The Drowned Choir", 1, {
        created_at: "2026-01-01T00:00:00.000Z",
      }),
    ]);

    expect(
      sortedThreats(state.worlds.currentWorld.currentWorldThreats.threatMap).map(
        (row) => row.id
      )
    ).toEqual(["threat-2", "threat-1", "threat-3"]);
  });

  it("holds only the revealed threats a player's listener delivers, and no details", () => {
    const state = createTestState();
    state.worlds.currentWorld.setCurrentWorldId("world-1");

    state.worlds.currentWorld.currentWorldThreats.subscribe("world-1", false);
    // A player never binds the GM topics and never loads the details.
    expect(threatsListener.isGM).toBe(false);
    expect(detailsListener.onChange).toBeUndefined();

    const revealed = threat("threat-1", "The Drowned Choir", 1, {
      shared_with_players: true,
    });
    threatsListener.onChange!([revealed]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldThreats.threatMap)
    ).toEqual(["threat-1"]);
    expect(
      state.worlds.currentWorld.currentWorldThreats.threatGMDetailsMap
    ).toEqual({});

    // Hiding it again takes it away at once: the shared topic sends the
    // key alone and the listener's next snapshot leaves it out.
    threatsListener.onChange!([]);
    expect(state.worlds.currentWorld.currentWorldThreats.threatMap).toEqual({});
  });
});
