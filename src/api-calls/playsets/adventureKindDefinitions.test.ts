// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  adventureKindDefinitions,
  getAdventureKindDefinition,
} from "./adventureKindDefinitions";
import { loreKindDefinition } from "./adventureKinds/loreKind";
import { npcKindDefinition } from "./adventureKinds/npcKind";
import { placeKindDefinition } from "./adventureKinds/placeKind";
import { randomTableKindDefinition } from "./adventureKinds/randomTableKind";
import type {
  PlaysetLocationGMDetailsTableRow,
  PlaysetLocationTableRow,
  PlaysetLoreTableRow,
  PlaysetNPCGMDetailsTableRow,
  PlaysetNPCTableRow,
  PlaysetRandomTableTableRow,
} from "./_getRef";

// Seam under test: the adventure kind definitions' public mapping
// surface (#798) — a stored row (with its notes, where the kind has
// them) to its adventure-package document item and back, plus the
// registry lookup later export/import code reads kinds through.

const loreRow: PlaysetLoreTableRow = {
  id: "lore-1",
  playset_id: "playset-1",
  name: "The Drowned Bell",
  image_filenames: ["bell.png"],
  icon: { name: "bell" },
  shared_with_players: false,
  tags: ["harbour", "bell"],
  picture_ids: ["picture-bell"],
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const placeRow: PlaysetLocationTableRow = {
  id: "place-1",
  playset_id: "playset-1",
  name: "Saltmere Abbey",
  parent_location_id: "place-parent",
  image_filenames: ["abbey.png"],
  icon: { name: "abbey" },
  shared_with_players: true,
  character_bonds: { "char-1": true },
  type: "settlement",
  fields: { population: "40" },
  map: {
    "3": {
      "4": {
        type: "location",
        background: { color: "grass" },
        locationIds: ["place-2", "place-3"],
      },
      "5": { type: "path", background: { color: "dirt" } },
    },
  },
  map_rows: 8,
  map_cols: 10,
  map_hex_size: 24,
  map_background_image_filename: "abbey-map.png",
  map_background_image_fit: "cover",
  map_stroke_color: "dark",
  show_map: true,
  picture_ids: ["picture-abbey"],
  map_background_picture_id: "picture-abbey-map",
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const placeGMDetails: PlaysetLocationGMDetailsTableRow = {
  location_id: "place-1",
  fields: { "bell-rope": "frayed" },
  descriptor: "Ruined and proud",
  trouble: "The tide no longer goes out.",
  location_features: "Old bell tower",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const npcRow: PlaysetNPCTableRow = {
  id: "npc-1",
  playset_id: "playset-1",
  name: "Brother Anselm",
  image_filenames: ["anselm.png"],
  icon: { name: "keeper" },
  shared_with_players: false,
  pronouns: "he/him",
  species: "human",
  last_location_id: "place-abbey",
  character_connections: { "char-1": true },
  character_bonds: { "char-2": true },
  character_bond_progress: { "char-2": 3 },
  rank: "dangerous",
  callsign: "Bell-Keeper",
  voice: "Whispers, never finishes a sentence",
  picture_ids: ["picture-anselm"],
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const npcGMDetails: PlaysetNPCGMDetailsTableRow = {
  npc_id: "npc-1",
  goal: "To keep the bell silent, whatever it costs",
  role: "Bell-keeper",
  descriptor: "Grey and patient",
  disposition: "Kind, then immovable",
  activity: "Tending the bell rope",
  first_look: "Ash on his sleeves",
  revealed_aspect: "He hears the drowned choir",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const randomTableRow: PlaysetRandomTableTableRow = {
  id: "table-1",
  playset_id: "playset-1",
  name: "Weather",
  shared_with_players: true,
  die_size: 6,
  rows: [
    { low: 1, high: 3, result: "Calm" },
    { low: 4, high: 6, result: "Storm" },
  ],
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

describe("adventure kind definitions", () => {
  it("maps a lore row with public and GM-only notes to its document item and back, field for field", () => {
    const item = loreKindDefinition.toDocumentItem({
      row: loreRow,
      key: "the-drowned-bell",
      publicNoteContent: markdownToYjsUpdate("The bell **rings** beneath the harbour."),
      gmNoteContent: markdownToYjsUpdate("Only the keeper knows."),
      pictureKeys: ["bell-picture"],
    });

    expect(item).toEqual({
      key: "the-drowned-bell",
      name: "The Drowned Bell",
      tags: ["harbour", "bell"],
      text: "The bell **rings** beneath the harbour.",
      gmNotes: "Only the keeper knows.",
      pictures: ["bell-picture"],
      hidden: true,
      app: { icon: { name: "bell" } },
    });

    expect(
      loreKindDefinition.fromDocumentItem(item, {
        pictureFilenames: ["bell.png"],
      })
    ).toEqual({
      name: "The Drowned Bell",
      image_filenames: ["bell.png"],
      icon: { name: "bell" },
      shared_with_players: false,
      tags: ["harbour", "bell"],
    });

    const noteContents = loreKindDefinition.documentItemToNoteContents?.(item);
    expect(noteContents).toBeDefined();
    expect(yjsUpdateToMarkdown(noteContents?.publicNoteContent)).toBe(
      "The bell **rings** beneath the harbour."
    );
    expect(yjsUpdateToMarkdown(noteContents?.gmNoteContent)).toBe(
      "Only the keeper knows."
    );
  });

  it("maps a gap-free 1d6 random table row to its document item and back, field for field", () => {
    const item = randomTableKindDefinition.toDocumentItem({
      row: randomTableRow,
      key: "weather",
    });

    expect(item).toEqual({
      key: "weather",
      name: "Weather",
      die: 6,
      gmOnly: false,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });

    expect(randomTableKindDefinition.fromDocumentItem(item)).toEqual({
      name: "Weather",
      shared_with_players: true,
      die_size: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
  });

  it("maps a place with a parent, a hex map naming two places, GM details and both notes to its document item and back, field for field", () => {
    const keyById = new Map([
      ["place-parent", "saltmere"],
      ["place-2", "abbey"],
      ["place-3", "quay"],
    ]);
    const item = placeKindDefinition.toDocumentItem({
      row: placeRow,
      gmDetails: placeGMDetails,
      key: "saltmere-abbey",
      publicNoteContent: markdownToYjsUpdate(
        "A grey abbey above the harbour."
      ),
      gmNoteContent: markdownToYjsUpdate("Only the keeper knows."),
      pictureKeys: ["abbey-picture"],
      backgroundPictureKey: "abbey-map-picture",
      placeKeyById: keyById,
    });

    expect(item).toEqual({
      key: "saltmere-abbey",
      name: "Saltmere Abbey",
      parent: "saltmere",
      description: "A grey abbey above the harbour.",
      gmNotes: "Only the keeper knows.",
      descriptor: "Ruined and proud",
      trouble: "The tide no longer goes out.",
      features: "Old bell tower",
      pictures: ["abbey-picture"],
      hexMap: {
        rows: 8,
        cols: 10,
        hexSize: 24,
        background: "abbey-map-picture",
        backgroundFit: "cover",
        strokeColor: "dark",
        shown: true,
        cells: [
          {
            row: 3,
            col: 4,
            type: "location",
            color: "grass",
            places: ["abbey", "quay"],
          },
          { row: 3, col: 5, type: "path", color: "dirt", places: [] },
        ],
      },
      hidden: false,
      app: {
        type: "settlement",
        icon: { name: "abbey" },
        fields: { population: "40" },
        gmFields: { "bell-rope": "frayed" },
        characterBonds: { "char-1": true },
      },
    });

    expect(
      placeKindDefinition.fromDocumentItem(item, {
        pictureFilenames: ["abbey.png"],
        backgroundPictureFilename: "abbey-map.png",
        placeIdByKey: new Map(
          [...keyById].map(([id, key]) => [key, id] as const)
        ),
      })
    ).toEqual({
      name: "Saltmere Abbey",
      parent_location_id: "place-parent",
      image_filenames: ["abbey.png"],
      icon: { name: "abbey" },
      shared_with_players: true,
      character_bonds: { "char-1": true },
      type: "settlement",
      fields: { population: "40" },
      map: {
        "3": {
          "4": {
            type: "location",
            background: { color: "grass" },
            locationIds: ["place-2", "place-3"],
          },
          "5": { type: "path", background: { color: "dirt" } },
        },
      },
      map_rows: 8,
      map_cols: 10,
      map_hex_size: 24,
      map_background_image_filename: "abbey-map.png",
      map_background_image_fit: "cover",
      map_stroke_color: "dark",
      show_map: true,
    });

    expect(placeKindDefinition.gmDetailsFromDocumentItem(item)).toEqual({
      fields: { "bell-rope": "frayed" },
      descriptor: "Ruined and proud",
      trouble: "The tide no longer goes out.",
      location_features: "Old bell tower",
    });

    const noteContents =
      placeKindDefinition.documentItemToNoteContents?.(item);
    expect(noteContents).toBeDefined();
    expect(yjsUpdateToMarkdown(noteContents?.publicNoteContent)).toBe(
      "A grey abbey above the harbour."
    );
    expect(yjsUpdateToMarkdown(noteContents?.gmNoteContent)).toBe(
      "Only the keeper knows."
    );
  });

  it("maps an NPC with rank, voice, GM details and a last-seen place to its document item and back, field for field", () => {
    const placeKeyById = new Map([["place-abbey", "abbey"]]);
    const item = npcKindDefinition.toDocumentItem({
      row: npcRow,
      gmDetails: npcGMDetails,
      key: "brother-anselm",
      publicNoteContent: markdownToYjsUpdate(
        "Keeper of the bell at Saltmere Abbey."
      ),
      gmNoteContent: markdownToYjsUpdate("He knows when the bell rings."),
      pictureKeys: ["anselm-picture"],
      placeKeyById,
    });

    expect(item).toEqual({
      key: "brother-anselm",
      name: "Brother Anselm",
      rank: "dangerous",
      role: "Bell-keeper",
      wants: "To keep the bell silent, whatever it costs",
      voice: "Whispers, never finishes a sentence",
      pronouns: "he/him",
      species: "human",
      callsign: "Bell-Keeper",
      descriptor: "Grey and patient",
      disposition: "Kind, then immovable",
      activity: "Tending the bell rope",
      firstLook: "Ash on his sleeves",
      revealedAspect: "He hears the drowned choir",
      lastSeenAt: "abbey",
      description: "Keeper of the bell at Saltmere Abbey.",
      gmNotes: "He knows when the bell rings.",
      pictures: ["anselm-picture"],
      hidden: true,
      app: {
        icon: { name: "keeper" },
        characterConnections: { "char-1": true },
        characterBonds: { "char-2": true },
        characterBondProgress: { "char-2": 3 },
      },
    });

    expect(
      npcKindDefinition.fromDocumentItem(item, {
        pictureFilenames: ["anselm.png"],
        placeIdByKey: new Map(
          [...placeKeyById].map(([id, key]) => [key, id] as const)
        ),
      })
    ).toEqual({
      name: "Brother Anselm",
      image_filenames: ["anselm.png"],
      icon: { name: "keeper" },
      shared_with_players: false,
      pronouns: "he/him",
      species: "human",
      last_location_id: "place-abbey",
      character_connections: { "char-1": true },
      character_bonds: { "char-2": true },
      character_bond_progress: { "char-2": 3 },
      rank: "dangerous",
      callsign: "Bell-Keeper",
      voice: "Whispers, never finishes a sentence",
    });

    expect(npcKindDefinition.gmDetailsFromDocumentItem(item)).toEqual({
      goal: "To keep the bell silent, whatever it costs",
      role: "Bell-keeper",
      descriptor: "Grey and patient",
      disposition: "Kind, then immovable",
      activity: "Tending the bell rope",
      first_look: "Ash on his sleeves",
      revealed_aspect: "He hears the drowned choir",
    });

    const noteContents = npcKindDefinition.documentItemToNoteContents?.(item);
    expect(noteContents).toBeDefined();
    expect(yjsUpdateToMarkdown(noteContents?.publicNoteContent)).toBe(
      "Keeper of the bell at Saltmere Abbey."
    );
    expect(yjsUpdateToMarkdown(noteContents?.gmNoteContent)).toBe(
      "He knows when the bell rings."
    );
  });

  it("maps a bare NPC with no rank, GM details, notes or last-seen place to its document item and back, field for field", () => {
    const bareRow: PlaysetNPCTableRow = {
      id: "npc-2",
      playset_id: "playset-1",
      name: "Minimal NPC",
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
      voice: null,
      picture_ids: [],
      created_at: "2027-01-03T00:00:00.000Z",
      updated_at: "2027-01-03T00:00:00.000Z",
    };
    const item = npcKindDefinition.toDocumentItem({
      row: bareRow,
      key: "minimal-npc",
      placeKeyById: new Map([["place-abbey", "abbey"]]),
    });

    expect(item).toEqual({
      key: "minimal-npc",
      name: "Minimal NPC",
      role: "",
      wants: "",
      voice: "",
      pronouns: "",
      species: "",
      callsign: "",
      descriptor: "",
      disposition: "",
      activity: "",
      firstLook: "",
      revealedAspect: "",
      description: "",
      gmNotes: "",
      pictures: [],
      hidden: false,
    });

    expect(npcKindDefinition.fromDocumentItem(item)).toEqual({
      name: "Minimal NPC",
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
      voice: null,
    });

    expect(npcKindDefinition.gmDetailsFromDocumentItem(item)).toEqual({
      goal: null,
      role: null,
      descriptor: null,
      disposition: null,
      activity: null,
      first_look: null,
      revealed_aspect: null,
    });
  });

  it("looks kinds up by id and lists them in dependency order", () => {
    expect(getAdventureKindDefinition("lore")?.id).toBe("lore");
    expect(getAdventureKindDefinition("random-table")?.id).toBe(
      "random-table"
    );
    expect(getAdventureKindDefinition("place")?.id).toBe("place");
    expect(getAdventureKindDefinition("npc")?.id).toBe("npc");
    expect(getAdventureKindDefinition("no-such-kind")).toBeUndefined();
    expect(adventureKindDefinitions.map((kind) => kind.id)).toEqual([
      "lore",
      "random-table",
      "place",
      "npc",
    ]);
  });
});
