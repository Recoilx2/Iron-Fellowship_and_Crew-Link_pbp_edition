import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the apply call's public behaviour (#824) —
// applyStagedDocument names the adventure and its staging to the
// one transactional apply and returns its counts and key map; a
// database refusal surfaces, and a result that is not shaped like
// counts and ids is refused rather than handed on. The supabase
// client is the boundary: the fake records the rpc call.

const state = {
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  result: null as unknown,
  failWith: null as string | null,
};

const APPLIED = {
  counts: { lore: 2, tables: 2 },
  ids: {
    lore: {
      "drowned-bell": "22222222-2222-2222-2222-222222222222",
      "tide-ledger": "33333333-3333-3333-3333-333333333333",
    },
    tables: {
      "coast-weather": "44444444-4444-4444-4444-444444444444",
      omen: "55555555-5555-5555-5555-555555555555",
    },
  },
};

beforeEach(() => {
  state.rpcCalls = [];
  state.result = APPLIED;
  state.failWith = null;
  vi.mocked(getSupabaseClient).mockReturnValue({
    rpc: (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args });
      if (state.failWith !== null) {
        return Promise.resolve({
          data: null,
          error: { message: state.failWith },
        });
      }
      return Promise.resolve({ data: state.result, error: null });
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

import { applyStagedDocument } from "./applyAdventureDocument";

describe("applyStagedDocument (#824)", () => {
  it("names the adventure and its staging to the apply and returns its counts and ids", async () => {
    const result = await applyStagedDocument({
      playsetId: "playset-1",
      stagingId: "11111111-1111-1111-1111-111111111111",
    });

    expect(state.rpcCalls).toEqual([
      {
        name: "apply_adventure_document",
        args: {
          p_playset_id: "playset-1",
          p_staging_id: "11111111-1111-1111-1111-111111111111",
        },
      },
    ]);
    expect(result).toEqual(APPLIED);
  });

  it("surfaces a database refusal", async () => {
    state.failWith = 'tables "omen": rows gap in ranges: no row covers 2-100';

    await expect(
      applyStagedDocument({
        playsetId: "playset-1",
        stagingId: "11111111-1111-1111-1111-111111111111",
      })
    ).rejects.toThrow(/rows gap/);
  });

  it("refuses a result that is not counts and ids", async () => {
    state.result = { counts: { lore: "two" }, ids: {} };

    await expect(
      applyStagedDocument({
        playsetId: "playset-1",
        stagingId: "11111111-1111-1111-1111-111111111111",
      })
    ).rejects.toThrow(/no result/);
  });
});
