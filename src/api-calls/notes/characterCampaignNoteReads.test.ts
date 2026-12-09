/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  campaignNoteRef,
  characterNoteRef,
  createInMemoryNoteDocumentStore,
} from "api-calls/notes/noteDocument";
import { decodeNoteBytes } from "api-calls/notes/noteText";
import { getAllNotesWithContent } from "api-calls/notes/getAllNotesWithContent";
import { fetchOutlineContentBytes } from "api-calls/assistant/outlineVersions";
import { decodeOutlineBytes } from "api-calls/assistant/outlineText";
import { NotesExporter } from "services/export/exporters/exportNotes";

// Seams under test (ticket #426): the notes-with-content read behind the
// notes exporter, and the outline content fetch, through the Note document
// module's interface run against its in-memory document. The note meta
// tables sit behind a stubbed Supabase client holding no contents rows, so
// note text can only arrive through the module — and the contents tables
// must never be queried at all.
const fake = vi.hoisted(() => ({
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  fromCalls: [] as string[],
}));

vi.mock("config/supabase.config", () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      fake.fromCalls.push(table);
      const filters: Array<[string, unknown]> = [];
      const filtered = () =>
        (fake.rows[table] ?? []).filter((row) =>
          filters.every(([column, value]) => row[column] === value)
        );
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: filtered()[0] ?? null, error: null }),
        then: (
          resolve: (value: { data: unknown[]; error: null }) => void,
          reject?: (reason: unknown) => void
        ) => Promise.resolve({ data: filtered(), error: null }).then(
          resolve,
          reject
        ),
      };
      return builder;
    },
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "gm-1" } } },
        error: null,
      }),
    },
  }),
}));

const NOW = "2026-12-08T00:00:00.000Z";

function characterNoteRow(id: string) {
  return {
    id,
    character_id: "character-1",
    title: `Note ${id}`,
    shared: false,
    sort_order: 1,
    created_at: NOW,
    updated_at: NOW,
  };
}

function campaignNoteRow(id: string, shared: boolean) {
  return {
    id,
    campaign_id: "campaign-1",
    title: `Note ${id}`,
    shared,
    kind: "note",
    sort_order: 2,
    created_by: "gm-1",
    created_at: NOW,
    updated_at: NOW,
  };
}

function textOf(bytes: Uint8Array | null): string {
  return bytes ? decodeNoteBytes(bytes) : "";
}

beforeEach(() => {
  fake.rows = {};
  fake.fromCalls.length = 0;
});

describe("character and campaign note reads (#426)", () => {
  it("reads a character note's text through the Note document module", async () => {
    fake.rows = { character_notes: [characterNoteRow("note-1")] };
    const store = createInMemoryNoteDocumentStore([
      { ref: characterNoteRef("note-1"), text: "Character diary." },
    ]);

    const notes = await getAllNotesWithContent({
      source: "character",
      ownerId: "character-1",
      store,
    });

    expect(notes).toHaveLength(1);
    expect(notes[0].meta.title).toBe("Note note-1");
    expect(textOf(notes[0].content)).toBe("Character diary.");
    expect(fake.fromCalls).not.toContain("character_note_contents");
  });

  it("reads a shared campaign note's text through the module, skipping unshared ones", async () => {
    fake.rows = {
      campaign_notes: [
        campaignNoteRow("note-2", true),
        campaignNoteRow("note-3", false),
      ],
    };
    const store = createInMemoryNoteDocumentStore([
      { ref: campaignNoteRef("note-2"), text: "Campaign plan." },
      { ref: campaignNoteRef("note-3"), text: "Private plan." },
    ]);

    const notes = await getAllNotesWithContent({
      source: "campaign",
      ownerId: "campaign-1",
      onlyShared: true,
      store,
    });

    expect(notes.map((note) => note.noteId)).toEqual(["note-2"]);
    expect(textOf(notes[0].content)).toBe("Campaign plan.");
    expect(fake.fromCalls).not.toContain("campaign_note_contents");
  });

  it("exports a character note's text through the module", async () => {
    fake.rows = { character_notes: [characterNoteRow("note-1")] };
    const store = createInMemoryNoteDocumentStore([
      { ref: characterNoteRef("note-1"), text: "Exported diary." },
    ]);
    const exporter = new NotesExporter({
      characterId: "character-1",
      includeUnsharedCampaignNotes: false,
      store,
    });

    const files = [];
    for await (const file of exporter.run()) {
      files.push(file);
    }

    expect(files).toHaveLength(1);
    const parsed = JSON.parse(files[0].contents.toString()) as {
      markdown: string;
    };
    expect(parsed.markdown).toBe("Exported diary.");
    expect(fake.fromCalls).not.toContain("character_note_contents");
  });

  it("fetches the outline's bytes through the module", async () => {
    fake.rows = {};
    const store = createInMemoryNoteDocumentStore([
      { ref: campaignNoteRef("outline-1"), text: "The outline text." },
    ]);

    const bytes = await fetchOutlineContentBytes("outline-1", store);

    expect(bytes).not.toBeNull();
    expect(decodeOutlineBytes(bytes as Uint8Array)).toBe("The outline text.");
    expect(fake.fromCalls).not.toContain("campaign_note_contents");
  });

  it("returns null content for a note the module has no saved text for", async () => {
    fake.rows = { character_notes: [characterNoteRow("note-missing")] };
    const store = createInMemoryNoteDocumentStore();

    const notes = await getAllNotesWithContent({
      source: "character",
      ownerId: "character-1",
      store,
    });

    expect(notes).toHaveLength(1);
    expect(notes[0].content).toBeNull();
  });
});
