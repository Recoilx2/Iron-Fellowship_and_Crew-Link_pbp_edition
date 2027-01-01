import { beforeEach, describe, expect, it, vi } from "vitest";

import { listPlaysets } from "api-calls/playsets/listPlaysets";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the adventure list call (#833). Archived adventures
// are filtered in the query parameters: by default (and for the New
// campaign adventure step) the archived-time-is-null filter rides on
// the query, and only an explicit includeArchived asks for them too.
const rows = [
  {
    id: "live-1",
    name: "Live Adventure",
    creator: "me",
    description: "",
    introduction: "",
    content_filter: {},
    suggested_ruleset_id: null,
    use_setting_truths: false,
    shared: false,
    archived_at: null,
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
  },
  {
    id: "archived-1",
    name: "Archived Adventure",
    creator: "me",
    description: "",
    introduction: "",
    content_filter: {},
    suggested_ruleset_id: null,
    use_setting_truths: false,
    shared: false,
    archived_at: "2027-01-01T00:00:00.000Z",
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
  },
];

const state = {
  isCalls: [] as Array<[string, unknown]>,
};

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

beforeEach(() => {
  state.isCalls = [];
  mockedGetSupabaseClient.mockReturnValue({
    from: () => {
      const filtered = () => {
        const keepArchived = !state.isCalls.some(
          ([column, value]) => column === "archived_at" && value === null
        );
        return keepArchived ? rows : rows.filter((row) => row.archived_at === null);
      };
      const query = {
        select: () => query,
        is: (column: string, value: unknown) => {
          state.isCalls.push([column, value]);
          return query;
        },
        order: async () => ({ data: filtered(), error: null }),
      };
      return query;
    },
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

describe("listPlaysets archived filtering (#833)", () => {
  it("excludes archived adventures in the query by default", async () => {
    const listed = await listPlaysets();

    expect(state.isCalls).toEqual([["archived_at", null]]);
    expect(listed.map((row) => row.id)).toEqual(["live-1"]);
  });

  it("includes archived adventures only when asked", async () => {
    const listed = await listPlaysets({ includeArchived: true });

    expect(state.isCalls).toEqual([]);
    expect(listed.map((row) => row.id)).toEqual(["live-1", "archived-1"]);
  });
});
