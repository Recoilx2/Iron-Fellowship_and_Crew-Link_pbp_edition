import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { chapterKindDefinition } from "./adventureKinds/chapterKind";
import type { PlaysetChapterTableRow } from "./adventureKinds/chapterKind";
import { sceneKindDefinition } from "./adventureKinds/sceneKind";
import type { PlaysetSceneTableRow } from "./adventureKinds/sceneKind";

vi.mock("config/supabase.config");

// Seam under test: the adventure Story section's read (#838) through
// the supabase client, the boundary -- the adventure's chapters come
// back in story order, each with its scenes in story order, read
// through the chapter and scene kind definitions' own tables and
// columns; a scene whose chapter is not among the adventure's
// chapters is left out, rows that are not shaped like their kind are
// dropped rather than handed on, and a failed read rejects instead of
// reading as no chapters. The fake records each read and answers it.

interface FakeRead {
  table: string;
  columns: string;
  filter: { column: string; value: unknown } | undefined;
  orders: string[];
}

interface FakeRow {
  data: unknown[] | null;
  error: { message: string } | null;
}

const state = {
  reads: [] as FakeRead[],
  rows: {} as Record<string, unknown[]>,
  failingTable: null as string | null,
  failure: "boom",
};

function fakeClient() {
  return {
    from(table: string) {
      const read: FakeRead = {
        table,
        columns: "",
        filter: undefined,
        orders: [],
      };
      state.reads.push(read);
      const answer = (): FakeRow =>
        state.failingTable === table
          ? { data: null, error: { message: state.failure } }
          : { data: state.rows[table] ?? [], error: null };
      const builder = {
        select(columns: string) {
          read.columns = columns;
          return builder;
        },
        eq(column: string, value: unknown) {
          read.filter = { column, value };
          return builder;
        },
        order(column: string, options?: { ascending?: boolean }) {
          read.orders.push(
            `${column} ${options?.ascending === false ? "desc" : "asc"}`
          );
          return builder;
        },
        then<TResult1, TResult2>(
          onfulfilled?: (value: FakeRow) => TResult1 | PromiseLike<TResult1>,
          onrejected?: (reason: unknown) => TResult2 | PromiseLike<TResult2>
        ) {
          return Promise.resolve(answer()).then(onfulfilled, onrejected);
        },
      };
      return builder;
    },
  } as unknown as ReturnType<typeof getSupabaseClient>;
}

function chapterRow(
  id: string,
  title: string,
  sortOrder: number,
  summary = ""
): PlaysetChapterTableRow {
  return {
    id,
    playset_id: "playset-1",
    title,
    summary,
    sort_order: sortOrder,
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
  };
}

function sceneRow(
  id: string,
  chapterId: string,
  title: string,
  sortOrder: number
): PlaysetSceneTableRow {
  return {
    id,
    playset_id: "playset-1",
    chapter_id: chapterId,
    sort_order: sortOrder,
    title,
    opening: "",
    stakes: "",
    intent: "",
    win_outcome: "",
    lose_outcome: "",
    skip_outcome: "",
    notes: "",
    npc_ids: [],
    place_ids: [],
    handout_ids: [],
    threat_ids: [],
    picture_ids: [],
    passage_book: null,
    passage_section: null,
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
  };
}

beforeEach(() => {
  state.reads = [];
  state.rows = {};
  state.failingTable = null;
  vi.mocked(getSupabaseClient).mockReturnValue(fakeClient());
});

import { listPlaysetChapters } from "./listPlaysetChapters";

describe("listPlaysetChapters", () => {
  it("reads the adventure's chapters and scenes through their kind definitions, in story order", async () => {
    state.rows[chapterKindDefinition.table] = [
      chapterRow("chapter-2", "What the Water Keeps", 1, "The ledger."),
      chapterRow("chapter-1", "Low Tide", 0),
    ];
    state.rows[sceneKindDefinition.table] = [
      sceneRow("scene-1", "chapter-1", "The Harbour-master's Offer", 0),
      sceneRow("scene-2", "chapter-1", "The Fish-wife's Warning", 1),
      sceneRow("scene-3", "chapter-2", "Down to the Ledger-house", 0),
    ];

    const chapters = await listPlaysetChapters({ playsetId: "playset-1" });

    const chapterRead = state.reads.find(
      (read) => read.table === chapterKindDefinition.table
    );
    expect(chapterRead).toBeDefined();
    expect(chapterRead?.columns).toBe(chapterKindDefinition.columns);
    expect(chapterRead?.filter).toEqual({
      column: "playset_id",
      value: "playset-1",
    });
    expect(chapterRead?.orders).toEqual([
      "sort_order asc",
      "created_at asc",
    ]);
    const sceneRead = state.reads.find(
      (read) => read.table === sceneKindDefinition.table
    );
    expect(sceneRead).toBeDefined();
    expect(sceneRead?.columns).toBe(sceneKindDefinition.columns);
    expect(sceneRead?.filter).toEqual({
      column: "playset_id",
      value: "playset-1",
    });
    expect(sceneRead?.orders).toEqual(["sort_order asc", "created_at asc"]);

    expect(
      chapters.map((view) => [
        view.chapter.title,
        view.scenes.map((scene) => scene.title),
      ])
    ).toEqual([
      ["What the Water Keeps", ["Down to the Ledger-house"]],
      [
        "Low Tide",
        ["The Harbour-master's Offer", "The Fish-wife's Warning"],
      ],
    ]);
  });

  it("leaves out a scene whose chapter is not among the adventure's chapters", async () => {
    state.rows[chapterKindDefinition.table] = [chapterRow("chapter-1", "Low Tide", 0)];
    state.rows[sceneKindDefinition.table] = [
      sceneRow("scene-1", "chapter-1", "Kept", 0),
      sceneRow("scene-9", "chapter-gone", "Orphaned", 1),
    ];

    const chapters = await listPlaysetChapters({ playsetId: "playset-1" });

    expect(chapters).toHaveLength(1);
    expect(chapters[0].scenes.map((scene) => scene.title)).toEqual(["Kept"]);
  });

  it("drops rows that are not shaped like their kind", async () => {
    state.rows[chapterKindDefinition.table] = [
      { id: "chapter-broken", title: "No playset" },
      chapterRow("chapter-1", "Low Tide", 0),
    ];
    state.rows[sceneKindDefinition.table] = [
      { id: "scene-broken", chapter_id: "chapter-1" },
      sceneRow("scene-1", "chapter-1", "Kept", 0),
    ];

    const chapters = await listPlaysetChapters({ playsetId: "playset-1" });

    expect(chapters.map((view) => view.chapter.title)).toEqual(["Low Tide"]);
    expect(chapters[0].scenes.map((scene) => scene.title)).toEqual(["Kept"]);
  });

  it("rejects when the read fails, rather than reading as no chapters", async () => {
    state.failingTable = sceneKindDefinition.table;
    state.rows[chapterKindDefinition.table] = [chapterRow("chapter-1", "Low Tide", 0)];

    await expect(
      listPlaysetChapters({ playsetId: "playset-1" })
    ).rejects.toThrow(/boom/);
  });
});
