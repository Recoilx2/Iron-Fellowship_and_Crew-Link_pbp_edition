import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createPlaysetRandomTable,
  updatePlaysetRandomTable,
} from "api-calls/playsets/playsetRandomTables";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the playset random tables API functions' public
// outcomes (#366). The supabase client is the boundary: a table whose
// ranges fail the shared check is refused with the problem named
// before the client is even asked for, so no database call is made; a
// sound table is inserted as given.
const createdRow = {
  id: "table-1",
  playset_id: "playset-1",
  name: "Weather",
  shared_with_players: false,
  die_size: 6,
  rows: [
    { low: 1, high: 3, result: "Calm" },
    { low: 4, high: 6, result: "Storm" },
  ],
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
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

describe("playset random tables API", () => {
  it("refuses to create a table with a gap, naming the gap, without any database call", async () => {
    await expect(
      createPlaysetRandomTable({
        playsetId: "playset-1",
        name: "Weather",
        dieSize: 6,
        rows: [
          { low: 1, high: 2, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      })
    ).rejects.toThrow(/gap/i);

    expect(mockedGetSupabaseClient).not.toHaveBeenCalled();
    expect(state.payloads).toEqual([]);
  });

  it("refuses to update a table with an overlap, naming it, without any database call", async () => {
    await expect(
      updatePlaysetRandomTable({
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

  it("refuses clearing the die size of a d6 table to the d100 default, naming the gap, and writes nothing", async () => {
    // The stored table is the d6 createdRow; clearing its die size
    // makes it a d100 whose rows end at 6, so rows 7-100 are a gap.
    await expect(
      updatePlaysetRandomTable({
        randomTableId: "table-1",
        dieSize: null,
      })
    ).rejects.toThrow(/gap/i);

    expect(state.updatedPayloads).toEqual([]);
  });

  it("creates a sound table and returns its row", async () => {
    await expect(
      createPlaysetRandomTable({
        playsetId: "playset-1",
        name: "Weather",
        sharedWithPlayers: false,
        dieSize: 6,
        rows: createdRow.rows,
      })
    ).resolves.toEqual(createdRow);

    expect(state.insertedInto).toEqual(["playset_random_tables"]);
    expect(state.payloads).toEqual([
      {
        playset_id: "playset-1",
        name: "Weather",
        shared_with_players: false,
        die_size: 6,
        rows: createdRow.rows,
      },
    ]);
  });
});
