import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  campaignCount,
  getRulesetUsage,
} from "api-calls/rulesets/getRulesetUsage";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the getRulesetUsage API function's public result
// (#728). The supabase client is the boundary; each test names the RPC
// response the database would give and asserts the shape the screens
// read (named rows and a count of the rest), plus the arguments the
// database function was called with.

interface RpcResponse {
  data: unknown;
  error: { message: string } | null;
}

const state = {
  response: { data: null, error: null } as RpcResponse,
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
};

beforeEach(() => {
  state.response = { data: null, error: null };
  state.calls = [];
  vi.mocked(getSupabaseClient).mockReturnValue({
    rpc: (name: string, args: Record<string, unknown>) => {
      state.calls.push({ name, args });
      return Promise.resolve(state.response);
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("getRulesetUsage", () => {
  it("asks ruleset_usage about the ruleset alone and reads the named rows and counts of the rest", async () => {
    state.response = {
      data: {
        campaigns: {
          named: [{ id: "c1", name: "Saltmere sessions" }],
          other_count: 2,
        },
        characters: {
          named: [{ id: "k1", name: "Ayla", campaign_id: "c1" }],
          other_count: 0,
        },
        asset: null,
      },
      error: null,
    };

    const usage = await getRulesetUsage({ rulesetId: "ruleset-1" });

    expect(state.calls).toEqual([
      {
        name: "ruleset_usage",
        args: { p_ruleset_id: "ruleset-1", p_asset_id: null },
      },
    ]);
    expect(usage).toEqual({
      campaigns: {
        named: [{ id: "c1", name: "Saltmere sessions" }],
        others: 2,
      },
      characters: {
        named: [{ id: "k1", name: "Ayla", campaignId: "c1" }],
        others: 0,
      },
      asset: null,
    });
    expect(campaignCount(usage)).toBe(3);
  });

  it("passes an asset id and reads the holders the same way", async () => {
    state.response = {
      data: {
        campaigns: { named: [], other_count: 1 },
        characters: { named: [], other_count: 0 },
        asset: {
          campaigns: { named: [], other_count: 1 },
          characters: {
            named: [{ id: "k1", name: "Ayla", campaign_id: null }],
            other_count: 3,
          },
        },
      },
      error: null,
    };

    const usage = await getRulesetUsage({
      rulesetId: "ruleset-1",
      assetId: "asset:ritualist",
    });

    expect(state.calls[0]?.args).toEqual({
      p_ruleset_id: "ruleset-1",
      p_asset_id: "asset:ritualist",
    });
    expect(usage.asset).toEqual({
      campaigns: { named: [], others: 1 },
      characters: {
        named: [{ id: "k1", name: "Ayla", campaignId: null }],
        others: 3,
      },
    });
  });

  it("fails with the database error when the function refuses", async () => {
    const failure = {
      message: "only the ruleset creator can see where it is used",
    };
    state.response = { data: null, error: failure };

    await expect(getRulesetUsage({ rulesetId: "ruleset-1" })).rejects.toBe(
      failure
    );
  });

  it("fails when the function returns nothing", async () => {
    state.response = { data: null, error: null };

    await expect(getRulesetUsage({ rulesetId: "ruleset-1" })).rejects.toThrow(
      /No usage was returned/
    );
  });
});
