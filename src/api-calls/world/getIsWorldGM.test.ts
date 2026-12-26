import { beforeEach, describe, expect, it, vi } from "vitest";

import { getIsWorldGM } from "api-calls/world/getIsWorldGM";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the client-side world-GM gate mirrors the
// database rule (campaign_members role = 'gm' on a campaign linked
// to the world) and fails closed on any read error. The fake
// applies the builder's filters for real -- eq on world, user and
// role, in on campaign ids -- so dropping a filter in the gate
// (say the role check) fails these tests instead of passing on
// whatever rows the fake was seeded with.
interface CampaignRow {
  id: string;
  world_id: string;
}
interface MembershipRow {
  campaign_id: string;
  user_id: string;
  role: string;
}

const state = {
  campaigns: [] as CampaignRow[],
  memberships: [] as MembershipRow[],
  campaignsError: null as unknown,
  membershipsError: null as unknown,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.campaigns = [{ id: "campaign-1", world_id: "world-1" }];
  state.memberships = [
    { campaign_id: "campaign-1", user_id: "gm-1", role: "gm" },
  ];
  state.campaignsError = null;
  state.membershipsError = null;
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => {
      if (table === "campaigns") {
        return {
          select: () => ({
            eq: async (column: string, value: string) => ({
              data: state.campaigns.filter(
                (row) =>
                  (row as unknown as Record<string, unknown>)[column] ===
                  value
              ),
              error: state.campaignsError,
            }),
          }),
        };
      }
      const filters: Array<{ column: string; value: unknown }> = [];
      const builder = {
        eq: (column: string, value: unknown) => {
          filters.push({ column, value });
          return builder;
        },
        in: async (column: string, values: string[]) => {
          const matches = (row: Record<string, unknown>) =>
            filters.every((filter) => row[filter.column] === filter.value) &&
            values.includes(row[column] as string);
          return {
            data: state.memberships.filter((row) =>
              matches(row as unknown as Record<string, unknown>)
            ),
            error: state.membershipsError,
          };
        },
      };
      return { select: () => builder };
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("getIsWorldGM", () => {
  it("is true for a GM of a linked campaign", async () => {
    await expect(getIsWorldGM("world-1", "gm-1")).resolves.toBe(true);
  });

  it("is false for a player of the linked campaign", async () => {
    state.memberships = [
      { campaign_id: "campaign-1", user_id: "player-1", role: "player" },
    ];
    await expect(getIsWorldGM("world-1", "player-1")).resolves.toBe(false);
  });

  it("is false when the GM roster row belongs to another user", async () => {
    state.memberships = [
      { campaign_id: "campaign-1", user_id: "other-gm", role: "gm" },
    ];
    await expect(getIsWorldGM("world-1", "gm-1")).resolves.toBe(false);
  });

  it("is false for a GM of a campaign not linked to the world", async () => {
    state.memberships = [
      { campaign_id: "campaign-2", user_id: "gm-1", role: "gm" },
    ];
    await expect(getIsWorldGM("world-1", "gm-1")).resolves.toBe(false);
  });

  it("is false when no linked campaign is visible", async () => {
    state.campaigns = [];
    await expect(getIsWorldGM("world-1", "outsider-1")).resolves.toBe(false);
  });

  it("fails closed on a read error", async () => {
    state.campaignsError = new Error("boom");
    await expect(getIsWorldGM("world-1", "gm-1")).resolves.toBe(false);
    state.campaignsError = null;
    state.membershipsError = new Error("boom");
    await expect(getIsWorldGM("world-1", "gm-1")).resolves.toBe(false);
  });
});
