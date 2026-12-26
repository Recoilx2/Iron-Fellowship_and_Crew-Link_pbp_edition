import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createInMemoryNoteDocumentStore,
  worldNoteRef,
} from "api-calls/notes/noteDocument";
import { decodeNoteBytes } from "api-calls/notes/noteText";
import { getAllNPCsForExport } from "api-calls/world/npcs/getAllNPCsForExport";
import { getAllLoreForExport } from "api-calls/world/lore/getAllLoreForExport";
import { getAllLocationsForExport } from "api-calls/world/locations/getAllLocationsForExport";

// Seam under test: the world exporters' item-note reads (ticket #427),
// through the Note document module's interface run against its in-memory
// document. The exporter tables (world_npcs, world_lore, world_locations
// and the item note-id rows in world_notes) sit behind a stubbed Supabase
// client; the note contents themselves exist only in the in-memory Note
// document store, so passing text can only come through the module.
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
  }),
}));

const NOW = "2026-12-08T00:00:00.000Z";

function npcRow(id: string) {
  return {
    id,
    world_id: "world-1",
    name: `NPC ${id}`,
    image_filenames: [],
    icon: null,
    shared_with_players: true,
    pronouns: null,
    species: null,
    last_location_id: null,
    character_connections: {},
    character_bonds: {},
    character_bond_progress: {},
    rank: null,
    callsign: null,
    voice: "Speaks in short, clipped sentences.",
    created_at: NOW,
    updated_at: NOW,
  };
}

function loreRow(id: string) {
  return {
    id,
    world_id: "world-1",
    name: `Lore ${id}`,
    image_filenames: [],
    icon: null,
    shared_with_players: true,
    tags: [],
    created_at: NOW,
    updated_at: NOW,
  };
}

function locationRow(id: string) {
  return {
    id,
    world_id: "world-1",
    name: `Location ${id}`,
    parent_location_id: null,
    image_filenames: [],
    icon: null,
    shared_with_players: true,
    character_bonds: {},
    type: null,
    fields: null,
    map: null,
    map_rows: null,
    map_cols: null,
    map_hex_size: null,
    map_background_image_filename: null,
    map_background_image_fit: null,
    map_stroke_color: null,
    show_map: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function noteIds(
  column: "npc_id" | "lore_id" | "location_id",
  itemId: string,
  publicNoteId: string,
  gmNoteId: string
) {
  return [
    { id: publicNoteId, gm_only: false, [column]: itemId },
    { id: gmNoteId, gm_only: true, [column]: itemId },
  ];
}

function textOf(bytes: Uint8Array | null): string {
  return bytes ? decodeNoteBytes(bytes) : "";
}

beforeEach(() => {
  fake.rows = {};
  fake.fromCalls.length = 0;
});

describe("world item note reads for export (#427)", () => {
  it("reads an NPC's public and GM-only notes through the Note document module", async () => {
    fake.rows = {
      world_npcs: [npcRow("npc-1")],
      world_notes: noteIds("npc_id", "npc-1", "npc-public-note", "npc-gm-note"),
      world_npc_gm_details: [],
    };
    const store = createInMemoryNoteDocumentStore([
      { ref: worldNoteRef("npc-public-note"), text: "NPC public notes." },
      { ref: worldNoteRef("npc-gm-note"), text: "NPC secret notes." },
    ]);

    const records = await getAllNPCsForExport("world-1", true, store);

    expect(records).toHaveLength(1);
    expect(records[0].doc.name).toBe("NPC npc-1");
    expect(records[0].doc.voice).toBe("Speaks in short, clipped sentences.");
    expect(textOf(records[0].notes)).toBe("NPC public notes.");
    expect(textOf(records[0].gmNotes)).toBe("NPC secret notes.");
    expect(fake.fromCalls).not.toContain("world_note_contents");
  });

  it("reads a location's notes through the module and leaves missing GM notes null", async () => {
    fake.rows = {
      world_locations: [locationRow("location-1")],
      world_notes: noteIds(
        "location_id",
        "location-1",
        "location-public-note",
        "location-gm-note"
      ),
      world_location_gm_details: [],
    };
    const store = createInMemoryNoteDocumentStore([
      { ref: worldNoteRef("location-public-note"), text: "Harbor notes." },
    ]);

    const records = await getAllLocationsForExport("world-1", true, store);

    expect(textOf(records[0].notes)).toBe("Harbor notes.");
    expect(records[0].gmNotes).toBeNull();
  });

  it("reads lore public notes for a non-owner export and never its GM notes", async () => {
    fake.rows = {
      world_lore: [loreRow("lore-1")],
      world_notes: noteIds("lore_id", "lore-1", "lore-public-note", "lore-gm-note"),
    };
    const store = createInMemoryNoteDocumentStore([
      { ref: worldNoteRef("lore-public-note"), text: "Shared oath notes." },
      { ref: worldNoteRef("lore-gm-note"), text: "Unshared oath notes." },
    ]);

    const records = await getAllLoreForExport("world-1", false, store);

    expect(textOf(records[0].notes)).toBe("Shared oath notes.");
    expect(records[0].gmNotes).toBeNull();
  });

  it("exports null notes for an item with no note rows", async () => {
    fake.rows = {
      world_lore: [loreRow("lore-orphan")],
      world_notes: [],
    };
    const store = createInMemoryNoteDocumentStore();

    const records = await getAllLoreForExport("world-1", true, store);

    expect(records[0].notes).toBeNull();
    expect(records[0].gmNotes).toBeNull();
  });
});
