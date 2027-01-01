import { describe, expect, it } from "vitest";

import {
  npcRowToDocument,
  npcUpdateToColumns,
  type NPCRow,
} from "api-calls/world/npcs/_getRef";

// Seam under test: the world NPC row mapping (ticket #360). A voice
// written through npcUpdateToColumns must come back through
// npcRowToDocument, and an empty voice is omitted on read-back.
const NOW = "2026-12-08T00:00:00.000Z";

function npcRow(overrides: Partial<NPCRow> = {}): NPCRow {
  return {
    id: "npc-1",
    world_id: "world-1",
    name: "Ash",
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
    picture_ids: [],
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

describe("world NPC voice mapping (#360)", () => {
  it("reads the voice from the row onto the NPC document", () => {
    expect(npcRowToDocument(npcRow()).voice).toBe(
      "Speaks in short, clipped sentences."
    );
  });

  it("writes the voice to the voice column", () => {
    expect(
      npcUpdateToColumns(npcRow({ voice: null }), {
        voice: "Drawls, and says little.",
      })
    ).toEqual({ voice: "Drawls, and says little." });
  });

  it("omits an empty voice from the document", () => {
    expect(npcRowToDocument(npcRow({ voice: null })).voice).toBeUndefined();
    expect(npcRowToDocument(npcRow({ voice: "" })).voice).toBeUndefined();
  });
});
