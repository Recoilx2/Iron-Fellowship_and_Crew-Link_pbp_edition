/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { savePlaysetItem } from "api-calls/playsets/savePlaysetItem";
import { decodeNoteContent } from "api-calls/notes/noteContent";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

// Seam under test: the hand-save call's public behaviour (#771). The
// supabase RPC is the boundary: each test names the response the
// database would give and asserts what the call sends the database
// (the notes in the stored note format, under the given id and
// sharing flag) and what it rejects with (the database's refusal).

const rpc = vi.hoisted(() => vi.fn());

const itemId = "11111111-2222-4333-8444-555555555555";
const playsetId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const state = {
  response: {
    data: [{ item_id: itemId, item_kind: "npc" }] as Array<{
      item_id: string;
      item_kind: string;
    }> | null,
    error: null as { message: string; code?: string } | null,
  },
};

function sentItem(): Record<string, unknown> {
  const call = rpc.mock.calls[0] as [
    string,
    { p_playset_id: string; p_item: Record<string, unknown> },
  ];
  return call[1].p_item;
}

beforeEach(() => {
  rpc.mockReset();
  state.response = {
    data: [{ item_id: itemId, item_kind: "npc" }],
    error: null,
  };
  rpc.mockImplementation(async () => state.response);
  vi.mocked(getSupabaseClient).mockReturnValue({
    rpc,
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

const npcItem = {
  kind: "npc" as const,
  id: itemId,
  sharedWithPlayers: true,
  name: "Miri Tidewalker",
  voice: "Low and quick",
  rank: "formidable" as const,
  gmDetails: {
    goal: "Get the ferry running",
    role: "Harbour pilot",
  },
  notes: {
    public: "Ask for **Miri** at the tide gate.",
    gmOnly: "She owes the harbormaster.",
  },
};

describe("savePlaysetItem", () => {
  it("sends the item under its given id and sharing flag, with both notes converted from Markdown to the stored note format, and returns the saved id and kind", async () => {
    const result = await savePlaysetItem({ playsetId, item: npcItem });

    expect(result).toEqual({ itemId, itemKind: "npc" });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [fnName, args] = rpc.mock.calls[0] as [
      string,
      { p_playset_id: string; p_item: Record<string, unknown> },
    ];
    expect(fnName).toBe("save_playset_item");
    expect(args.p_playset_id).toBe(playsetId);

    const sent = sentItem();
    expect(sent).toMatchObject({
      kind: "npc",
      id: itemId,
      sharedWithPlayers: true,
      name: "Miri Tidewalker",
      voice: "Low and quick",
      rank: "formidable",
      gmDetails: { goal: "Get the ferry running", role: "Harbour pilot" },
    });
    const notes = sent.notes as { publicContent: string; gmOnlyContent: string };
    expect(
      yjsUpdateToMarkdown(decodeNoteContent(notes.publicContent))
    ).toBe("Ask for **Miri** at the tide gate.");
    expect(
      yjsUpdateToMarkdown(decodeNoteContent(notes.gmOnlyContent))
    ).toBe("She owes the harbormaster.");
  });

  it("rejects with the database's refusal", async () => {
    const refusal = {
      message: "only the playset creator can save a playset item",
      code: "42501",
    };
    state.response = { data: null, error: refusal };

    await expect(
      savePlaysetItem({ playsetId, item: npcItem })
    ).rejects.toBe(refusal);
  });

  it("sends a random table with its rows, id and sharing flag and no notes", async () => {
    state.response = {
      data: [{ item_id: itemId, item_kind: "random-table" }],
      error: null,
    };

    const result = await savePlaysetItem({
      playsetId,
      item: {
        kind: "random-table",
        id: itemId,
        sharedWithPlayers: false,
        name: "Harbour weather",
        dieSize: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      },
    });

    expect(result).toEqual({ itemId, itemKind: "random-table" });
    expect(sentItem()).toEqual({
      kind: "random-table",
      id: itemId,
      sharedWithPlayers: false,
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
  });
});
