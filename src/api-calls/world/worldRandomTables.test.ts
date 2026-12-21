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
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.insertedInto = [];
  state.payloads = [];
  state.updatedPayloads = [];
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
          maybeSingle: async () => ({ data: createdRow, error: null }),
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
