import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the browser book-search call's public behaviour
// (#834) — searchAdventureBooks names the adventure, the trimmed
// query and the limit to search_adventure_books and returns the
// hits in the server's rank order (book key, section key, heading,
// level, rank, snippet with [[ ]] markers); a blank query or a
// missing adventure is refused before any call, a database refusal
// surfaces, and a result that is not shaped like hits is refused
// rather than handed on. The supabase client is the boundary: the
// fake records the rpc call.

const state = {
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  result: null as unknown,
  failWith: null as string | null,
};

const HITS = [
  {
    book_key: "main",
    section_key: "the-bell-tower",
    heading: "The Bell Tower",
    level: 2,
    rank: 0.42,
    snippet: "## [[The]] [[Bell Tower]] above the harbour",
  },
  {
    book_key: "main",
    section_key: "the-harbour",
    heading: "The Harbour",
    level: 2,
    rank: 0.17,
    snippet: "Sailors point at the [[bell tower]] across the water",
  },
];

beforeEach(() => {
  state.rpcCalls = [];
  state.result = HITS;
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

import { searchAdventureBooks } from "./searchAdventureBooks";

describe("searchAdventureBooks (#834)", () => {
  it("names the adventure, the trimmed query and the limit, and returns the hits in rank order", async () => {
    const hits = await searchAdventureBooks({
      playsetId: "playset-1",
      query: "  bell tower  ",
      limit: 5,
    });

    expect(state.rpcCalls).toEqual([
      {
        name: "search_adventure_books",
        args: {
          p_playset_id: "playset-1",
          p_query: "bell tower",
          p_limit: 5,
        },
      },
    ]);
    expect(hits).toEqual([
      {
        bookKey: "main",
        sectionKey: "the-bell-tower",
        heading: "The Bell Tower",
        level: 2,
        rank: 0.42,
        snippet: "## [[The]] [[Bell Tower]] above the harbour",
      },
      {
        bookKey: "main",
        sectionKey: "the-harbour",
        heading: "The Harbour",
        level: 2,
        rank: 0.17,
        snippet: "Sailors point at the [[bell tower]] across the water",
      },
    ]);
  });

  it("clamps an out-of-fence limit to the server's 1..50", async () => {
    await searchAdventureBooks({
      playsetId: "playset-1",
      query: "bell",
      limit: 999,
    });
    await searchAdventureBooks({
      playsetId: "playset-1",
      query: "bell",
      limit: 0,
    });

    expect(state.rpcCalls.map((call) => call.args.p_limit)).toEqual([50, 1]);
  });

  it("leaves the limit to the server when the caller sets none", async () => {
    await searchAdventureBooks({ playsetId: "playset-1", query: "bell" });

    expect(state.rpcCalls).toEqual([
      {
        name: "search_adventure_books",
        args: { p_playset_id: "playset-1", p_query: "bell", p_limit: null },
      },
    ]);
  });

  it("refuses a blank query or a missing adventure before any call", async () => {
    await expect(
      searchAdventureBooks({ playsetId: "playset-1", query: "   " })
    ).rejects.toThrow(/some words/i);
    await expect(
      searchAdventureBooks({ playsetId: "", query: "bell" })
    ).rejects.toThrow(/adventure/i);
    expect(state.rpcCalls).toEqual([]);
  });

  it("surfaces a database refusal", async () => {
    state.failWith = "must be signed in to search adventure books";

    await expect(
      searchAdventureBooks({ playsetId: "playset-1", query: "bell" })
    ).rejects.toThrow(/signed in/);
  });

  it("refuses a result that is not shaped like hits", async () => {
    state.result = [{ book_key: "main", section_key: "the-bell-tower" }];

    await expect(
      searchAdventureBooks({ playsetId: "playset-1", query: "bell" })
    ).rejects.toThrow(/unexpected/);
  });
});
