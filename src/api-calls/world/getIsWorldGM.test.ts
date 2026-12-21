import { beforeEach, describe, expect, it, vi } from "vitest";

import { getIsWorldGM } from "api-calls/world/getIsWorldGM";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the client-side world-GM gate mirrors the
// database rule (campaign_members role = 'gm' on a campaign linked
// to the world) and fails closed on any read error.
const state = {
  campaigns: [] as Array<{ id: string }>,
  memberships: [] as Array<{ campaign_id: string }>,
  campaignsError: null as unknown,
  membershipsError: null as unknown,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.campaigns = [{ id: "campaign-1" }];
  state.memberships = [{ campaign_id: "campaign-1" }];
  state.campaignsError = null;
  state.membershipsError = null;
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => {
      if (table === "campaigns") {
        return {
          select: () => ({
            eq: async () => ({ data: state.campaigns, error: state.campaignsError }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              in: async () => ({
                data: state.memberships,
                error: state.membershipsError,
              }),
            }),
          }),
        }),
      };
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("getIsWorldGM", () => {
  it("is true for a GM of a linked campaign", async () => {
    await expect(getIsWorldGM("world-1", "gm-1")).resolves.toBe(true);
  });

  it("is false for a player of the linked campaign", async () => {
    state.memberships = [];
    await expect(getIsWorldGM("world-1", "player-1")).resolves.toBe(false);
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
