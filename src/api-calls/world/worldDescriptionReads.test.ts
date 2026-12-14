import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { encodeNoteContent } from "api-calls/notes/noteContent";
import {
  createInMemoryNoteDocumentStore,
  worldDescriptionRef,
} from "api-calls/notes/noteDocument";
import { replaceNoteTextInDoc, decodeNoteBytes } from "api-calls/notes/noteText";
import { getWorldForExport } from "api-calls/world/getWorldForExport";

// Seam under test: the world exporter's description read (ticket #429),
// through the Note document module's interface run against its in-memory
// document. The world row itself sits behind a stubbed Supabase client;
// the module bytes are seeded only in the in-memory Note document, so
// text arriving via the module proves the exporter reads its
// description through the module rather than the row mapping alone.
const fake = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
}));

vi.mock("config/supabase.config", () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      if (table !== "worlds") {
        throw new Error(`unexpected table ${table}`);
      }
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: fake.row, error: null }),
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
});

describe("world description reads for export (#429)", () => {
  it("reads the description through the Note document module", async () => {
    fake.row = worldRow(savedDescription("Row copy description."));
    const store = createInMemoryNoteDocumentStore([
      { ref: worldDescriptionRef("world-1"), text: "Module description." },
    ]);

    const doc = await getWorldForExport("world-1", store);

    expect(doc?.name).toBe("Ironlands");
    expect(textOf(doc?.worldDescription)).toBe("Module description.");
  });

  it("falls back to the row-mapped description when the module has no saved bytes", async () => {
    fake.row = worldRow(savedDescription("Row copy description."));
    const store = createInMemoryNoteDocumentStore();

    const doc = await getWorldForExport("world-1", store);

    expect(textOf(doc?.worldDescription)).toBe("Row copy description.");
  });

  it("exports no description when neither the row nor the module has one", async () => {
    fake.row = worldRow(null);
    const store = createInMemoryNoteDocumentStore();

    const doc = await getWorldForExport("world-1", store);

    expect(doc?.worldDescription).toBeUndefined();
  });
});
