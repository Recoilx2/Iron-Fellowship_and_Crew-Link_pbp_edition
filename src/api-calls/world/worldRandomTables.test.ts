import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createWorldRandomTable,
  updateWorldRandomTable,
} from "api-calls/world/worldRandomTables";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the world random tables API functions' public
// outcomes (#390). The supabase client is the boundary: a table whose
// ranges fail the shared check is refused with the problem named
// before the client is even asked for, so no database call is made; a
// sound table is inserted as given.
const createdRow = {
  id: "table-1",
  world_id: "world-1",
  name: "Weather",
  shared_with_players: false,
  die_size: 6,
  rows: [
    { low: 1, high: 3, result: "Calm" },
    { low: 4, high: 6, result: "Storm" },
  ],
  created_at: "2027-01-04T00:00:00.000Z",
  updated_at: "2027-01-04T00:00:00.000Z",
};

const state = {
  insertedInto: [] as string[],
  payloads: [] as Record<string, unknown>[],
  updatedPayloads: [] as Record<string, unknown>[],
  storedRow: createdRow as typeof createdRow,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.insertedInto = [];
  state.payloads = [];
  state.updatedPayloads = [];
  state.storedRow = createdRow;
  vi.clearAllMocks();
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      insert: (payload: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            state.insertedInto.push(table);
            state.payloads.push(payload);
            return { data: createdRow, error: null };
          },
        }),
      }),
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state.storedRow, error: null }),
        }),
      }),
      update: (payload: Record<string, unknown>) => ({
        eq: () => ({
          select: () => ({
            single: async () => {
              state.updatedPayloads.push(payload);
              return { data: createdRow, error: null };
            },
          }),
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("world random tables API", () => {
  it("refuses to create a table with an overlap, naming it, without any database call", async () => {
    await expect(
      createWorldRandomTable({
        worldId: "world-1",
        name: "Weather",
        dieSize: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 3, high: 6, result: "Storm" },
        ],
      })
    ).rejects.toThrow(/overlap/i);

    expect(mockedGetSupabaseClient).not.toHaveBeenCalled();
    expect(state.payloads).toEqual([]);
  });

  it("refuses to update a table with an overlap, naming it, without any database call", async () => {
    await expect(
      updateWorldRandomTable({
        randomTableId: "table-1",
        dieSize: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 3, high: 6, result: "Storm" },
        ],
      })
    ).rejects.toThrow(/overlap/i);

    expect(mockedGetSupabaseClient).not.toHaveBeenCalled();
    expect(state.updatedPayloads).toEqual([]);
  });

  it("checks a rows-only update against the stored die size and writes only the rows", async () => {
    // The stored table is a d6; rows ending at 6 pass only when the
    // stored die size is fetched (against the d100 default they
    // would leave a gap).
    const rows = [
      { low: 1, high: 2, result: "Calm" },
      { low: 3, high: 6, result: "Storm" },
    ];
    await expect(
      updateWorldRandomTable({ randomTableId: "table-1", rows })
    ).resolves.toEqual(createdRow);

    expect(state.updatedPayloads).toEqual([{ rows }]);
  });

  it("refuses clearing the die size of a d6 table to the d100 default, naming the gap, and writes nothing", async () => {
    // The stored rows end at 6; clearing the die size makes it a
    // d100 with rows 7-100 missing. Only the fetched stored rows
    // catch this.
    await expect(
      updateWorldRandomTable({
        randomTableId: "table-1",
        dieSize: null,
      })
    ).rejects.toThrow(/gap/i);

    expect(state.updatedPayloads).toEqual([]);
  });

  it("refuses a die-size-only update whose stored rows overlap, naming it, and writes nothing", async () => {
    state.storedRow = {
      ...createdRow,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 3, high: 6, result: "Storm" },
      ],
    };
    await expect(
      updateWorldRandomTable({ randomTableId: "table-1", dieSize: 6 })
    ).rejects.toThrow(/overlap/i);

    expect(state.updatedPayloads).toEqual([]);
  });

  it("creates a sound table and returns its row", async () => {
    await expect(
      createWorldRandomTable({
        worldId: "world-1",
        name: "Weather",
        sharedWithPlayers: false,
        dieSize: 6,
        rows: createdRow.rows,
      })
    ).resolves.toEqual(createdRow);

    expect(state.insertedInto).toEqual(["world_random_tables"]);
    expect(state.payloads).toEqual([
      {
        world_id: "world-1",
        name: "Weather",
        shared_with_players: false,
        die_size: 6,
        rows: createdRow.rows,
      },
    ]);
  });
});
