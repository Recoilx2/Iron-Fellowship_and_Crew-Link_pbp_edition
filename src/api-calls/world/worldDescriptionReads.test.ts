import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { encodeNoteContent } from "api-calls/notes/noteContent";
import { replaceNoteTextInDoc, decodeNoteBytes } from "api-calls/notes/noteText";
import { getWorldForExport } from "api-calls/world/getWorldForExport";

// Seam under test: the world exporter's world read (ticket #474). The
// world row already carries the description's saved copy, decoded by the
// row mapping, so the export read must fetch the row once and take the
// description from that one read — not fetch the row again through the
// Note document module's bulk saved-copy read. The Supabase client is
// the system boundary here; the worlds-table calls it receives are the
// observable read count.
const fake = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  fromCalls: [] as string[],
}));

vi.mock("config/supabase.config", () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      fake.fromCalls.push(table);
      if (table !== "worlds") {
        throw new Error(`unexpected table ${table}`);
      }
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        maybeSingle: async () => ({ data: fake.row, error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
      };
      return builder;
    },
  }),
}));

function savedDescription(text: string): string {
  const doc = new Y.Doc();
  replaceNoteTextInDoc(doc, text);
  return encodeNoteContent(Y.encodeStateAsUpdate(doc));
}

function worldRow(description: string | null) {
  return {
    id: "world-1",
    setting_key: "ironlands",
    name: "Ironlands",
    description,
    new_truths: {},
    show_truths: true,
    owner_ids: ["user-1"],
    created_at: "2026-11-12T00:00:00.000Z",
    updated_at: "2026-11-12T00:00:00.000Z",
  };
}

function textOf(bytes: Uint8Array | undefined): string {
  if (!bytes) return "";
  try {
    return decodeNoteBytes(bytes);
  } catch {
    return "";
  }
}

beforeEach(() => {
  fake.row = null;
  fake.fromCalls.length = 0;
});

describe("world description reads for export (#474)", () => {
  it("reads the world row once, description from that read", async () => {
    fake.row = worldRow(savedDescription("Row copy description."));

    const doc = await getWorldForExport("world-1");

    expect(doc?.name).toBe("Ironlands");
    expect(textOf(doc?.worldDescription)).toBe("Row copy description.");
    expect(fake.fromCalls.filter((table) => table === "worlds")).toHaveLength(
      1
    );
  });

  it("exports no description when the row has none", async () => {
    fake.row = worldRow(null);

    const doc = await getWorldForExport("world-1");

    expect(doc?.worldDescription).toBeUndefined();
    expect(fake.fromCalls.filter((table) => table === "worlds")).toHaveLength(
      1
    );
  });

  it("returns null when there is no world row", async () => {
    fake.row = null;

    await expect(getWorldForExport("world-1")).resolves.toBeNull();
  });
});
