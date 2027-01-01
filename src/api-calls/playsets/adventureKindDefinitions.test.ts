// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  adventureKindDefinitions,
  getAdventureKindDefinition,
} from "./adventureKindDefinitions";
import { chapterKindDefinition } from "./adventureKinds/chapterKind";
import { handoutKindDefinition } from "./adventureKinds/handoutKind";
import { loreKindDefinition } from "./adventureKinds/loreKind";
import { npcKindDefinition } from "./adventureKinds/npcKind";
import { pictureKindDefinition } from "./adventureKinds/pictureKind";
import { placeKindDefinition } from "./adventureKinds/placeKind";
import { randomTableKindDefinition } from "./adventureKinds/randomTableKind";
import {
  sceneKindDefinition,
  type PlaysetSceneTableRow,
  type SceneDocumentItem,
} from "./adventureKinds/sceneKind";
import {
  threatKindDefinition,
  type PlaysetThreatGMDetailsTableRow,
  type PlaysetThreatTableRow,
} from "./adventureKinds/threatKind";
import type { PlaysetChapterTableRow } from "./adventureKinds/chapterKind";
import type { PlaysetHandoutTableRow } from "./adventureKinds/handoutKind";
import type { PlaysetPictureTableRow } from "./adventureKinds/pictureKind";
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

const pictureRow: PlaysetPictureTableRow = {
  id: "picture-1",
  playset_id: "playset-1",
  storage_name: "playsets/playset-1/9f2c4a1d9e7b6c5a4d3e2f1a0b9c8d7e.jpg",
  preview_name: "playsets/playset-1/9f2c4a1d9e7b6c5a4d3e2f1a0b9c8d7e-preview.jpg",
  digest: "9f2c4a1d9e7b6c5a4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c",
  original_file_name: "saltmere-harbour.jpg",
  package_path: "pictures/saltmere-harbour.jpg",
  mime_type: "image/jpeg",
  size_bytes: 184320,
  width: 1600,
  height: 900,
  caption: "The harbour at dusk",
  tags: ["harbour", "dusk"],
  kind: "map",
  shared_with_players: true,
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const handoutRow: PlaysetHandoutTableRow = {
  id: "handout-1",
  playset_id: "playset-1",
  title: "Wanted: the bell thief",
  text: "**Ten silver** for the bell thief's name.",
  picture_id: "picture-1",
  shared_with_players: true,
  sort_order: 20,
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const threatRow: PlaysetThreatTableRow = {
  id: "threat-1",
  playset_id: "playset-1",
  name: "The Drowned Choir",
  rank: "formidable",
  menace_ticks: 12,
  description: "The choir sings louder each night.",
  picture_ids: ["picture-1", "picture-2"],
  shared_with_players: false,
  sort_order: 30,
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const threatGMDetails: PlaysetThreatGMDetailsTableRow = {
  threat_id: "threat-1",
  goal: "To raise the bell from the harbour",
  when_full: "The bell tolls and the drowned rise",
  notes: "One mark each time the choir is heard.",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const chapterRow: PlaysetChapterTableRow = {
  id: "chapter-1",
  playset_id: "playset-1",
  title: "The Drowned Bell",
  summary: "**Night one.** The harbour goes quiet.",
  sort_order: 10,
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const firstSceneRow: PlaysetSceneTableRow = {
  id: "scene-1",
  playset_id: "playset-1",
  chapter_id: "chapter-1",
  sort_order: 10,
  title: "The ferry crossing",
  opening: "The ferry is late.",
  stakes: "The party is seen crossing.",
  intent: "Meet the ferryman.",
  win_outcome: "He gives them passage.",
  lose_outcome: "They swim for it.",
  skip_outcome: "They take the coast road.",
  notes: "The ferryman wants a coin first.",
  npc_ids: ["npc-1"],
  place_ids: ["place-1"],
  handout_ids: ["handout-1"],
  threat_ids: ["threat-1"],
  picture_ids: ["picture-1"],
  passage_book: "saltmere",
  passage_section: "the-ferry-crossing",
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const bareSceneRow: PlaysetSceneTableRow = {
  id: "scene-2",
  playset_id: "playset-1",
  chapter_id: "chapter-1",
  sort_order: 20,
  title: "The empty quay",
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
        pictureIds: ["picture-bell"],
        pictureFilenames: ["bell.png"],
      })
    ).toEqual({
      name: "The Drowned Bell",
      image_filenames: ["bell.png"],
      picture_ids: ["picture-bell"],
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
        pictureIds: ["picture-abbey"],
        pictureFilenames: ["abbey.png"],
        backgroundPictureId: "picture-abbey-map",
        backgroundPictureFilename: "abbey-map.png",
        placeIdByKey: new Map(
          [...keyById].map(([id, key]) => [key, id] as const)
        ),
      })
    ).toEqual({
      name: "Saltmere Abbey",
      parent_location_id: "place-parent",
      image_filenames: ["abbey.png"],
      picture_ids: ["picture-abbey"],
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
      map_background_picture_id: "picture-abbey-map",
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
        pictureIds: ["picture-anselm"],
        pictureFilenames: ["anselm.png"],
        placeIdByKey: new Map(
          [...placeKeyById].map(([id, key]) => [key, id] as const)
        ),
      })
    ).toEqual({
      name: "Brother Anselm",
      image_filenames: ["anselm.png"],
      picture_ids: ["picture-anselm"],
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
      picture_ids: [],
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

  it("maps a picture record to its document item and back, field for field", () => {
    const item = pictureKindDefinition.toDocumentItem({
      row: pictureRow,
      key: "saltmere-harbour",
    });

    expect(item).toEqual({
      key: "saltmere-harbour",
      file: "pictures/saltmere-harbour.jpg",
      caption: "The harbour at dusk",
      tags: ["harbour", "dusk"],
      kind: "map",
      hidden: false,
    });

    expect(
      pictureKindDefinition.toDocumentItem({
        row: { ...pictureRow, package_path: "" },
        key: "saltmere-harbour",
      }).file
    ).toBe("saltmere-harbour.jpg");

    expect(pictureKindDefinition.fromDocumentItem(item)).toEqual({
      caption: "The harbour at dusk",
      tags: ["harbour", "dusk"],
      kind: "map",
      shared_with_players: true,
    });
  });

  it("maps a handout with its picture to its document item and back, field for field", () => {
    const item = handoutKindDefinition.toDocumentItem({
      row: handoutRow,
      key: "wanted-bell-thief",
      pictureKey: "saltmere-harbour",
    });

    expect(item).toEqual({
      key: "wanted-bell-thief",
      title: "Wanted: the bell thief",
      text: "**Ten silver** for the bell thief's name.",
      picture: "saltmere-harbour",
      hidden: false,
    });

    expect(
      handoutKindDefinition.fromDocumentItem(item, { pictureId: "picture-1" })
    ).toEqual({
      title: "Wanted: the bell thief",
      text: "**Ten silver** for the bell thief's name.",
      picture_id: "picture-1",
      shared_with_players: true,
    });
  });

  it("maps a threat with its GM details to its document item and back, field for field", () => {
    const item = threatKindDefinition.toDocumentItem({
      row: threatRow,
      gmDetails: threatGMDetails,
      key: "drowned-choir",
      pictureKeys: ["saltmere-harbour", "choir-portrait"],
    });

    expect(item).toEqual({
      key: "drowned-choir",
      name: "The Drowned Choir",
      rank: "formidable",
      goal: "To raise the bell from the harbour",
      description: "The choir sings louder each night.",
      whenFull: "The bell tolls and the drowned rise",
      notes: "One mark each time the choir is heard.",
      menaceTicks: 12,
      pictures: ["saltmere-harbour", "choir-portrait"],
      hidden: true,
    });

    expect(
      threatKindDefinition.fromDocumentItem(item, {
        pictureIds: ["picture-1", "picture-2"],
      })
    ).toEqual({
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 12,
      description: "The choir sings louder each night.",
      picture_ids: ["picture-1", "picture-2"],
      shared_with_players: false,
    });

    expect(threatKindDefinition.gmDetailsFromDocumentItem(item)).toEqual({
      goal: "To raise the bell from the harbour",
      when_full: "The bell tolls and the drowned rise",
      notes: "One mark each time the choir is heard.",
    });
  });

  it("maps a chapter holding two scenes, one with links and a passage, to its document item and back, field for field", () => {
    const firstScene: SceneDocumentItem = sceneKindDefinition.toDocumentItem({
      row: firstSceneRow,
      key: "the-ferry-crossing",
      npcKeyById: new Map([["npc-1", "brother-anselm"]]),
      placeKeyById: new Map([["place-1", "saltmere-abbey"]]),
      handoutKeyById: new Map([["handout-1", "wanted-bell-thief"]]),
      threatKeyById: new Map([["threat-1", "drowned-choir"]]),
      pictureKeyById: new Map([["picture-1", "saltmere-harbour"]]),
    });

    expect(firstScene).toEqual({
      key: "the-ferry-crossing",
      title: "The ferry crossing",
      opening: "The ferry is late.",
      stakes: "The party is seen crossing.",
      intent: "Meet the ferryman.",
      outcomes: {
        win: "He gives them passage.",
        lose: "They swim for it.",
        skip: "They take the coast road.",
      },
      notes: "The ferryman wants a coin first.",
      npcs: ["brother-anselm"],
      places: ["saltmere-abbey"],
      handouts: ["wanted-bell-thief"],
      threats: ["drowned-choir"],
      pictures: ["saltmere-harbour"],
      passage: { book: "saltmere", section: "the-ferry-crossing" },
    });

    const firstSceneColumns = sceneKindDefinition.fromDocumentItem(firstScene, {
      npcIdByKey: new Map([["brother-anselm", "npc-1"]]),
      placeIdByKey: new Map([["saltmere-abbey", "place-1"]]),
      handoutIdByKey: new Map([["wanted-bell-thief", "handout-1"]]),
      threatIdByKey: new Map([["drowned-choir", "threat-1"]]),
      pictureIdByKey: new Map([["saltmere-harbour", "picture-1"]]),
    });

    expect(firstSceneColumns).toEqual({
      title: "The ferry crossing",
      opening: "The ferry is late.",
      stakes: "The party is seen crossing.",
      intent: "Meet the ferryman.",
      win_outcome: "He gives them passage.",
      lose_outcome: "They swim for it.",
      skip_outcome: "They take the coast road.",
      notes: "The ferryman wants a coin first.",
      npc_ids: ["npc-1"],
      place_ids: ["place-1"],
      handout_ids: ["handout-1"],
      threat_ids: ["threat-1"],
      picture_ids: ["picture-1"],
      passage_book: "saltmere",
      passage_section: "the-ferry-crossing",
    });

    const bareScene = sceneKindDefinition.toDocumentItem({
      row: bareSceneRow,
      key: "the-empty-quay",
    });

    expect(bareScene).toEqual({
      key: "the-empty-quay",
      title: "The empty quay",
      opening: "",
      stakes: "",
      intent: "",
      notes: "",
      npcs: [],
      places: [],
      handouts: [],
      threats: [],
      pictures: [],
    });

    const bareSceneColumns =
      sceneKindDefinition.fromDocumentItem(bareScene);

    expect(bareSceneColumns).toEqual({
      title: "The empty quay",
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
    });

    const chapter = chapterKindDefinition.toDocumentItem({
      row: chapterRow,
      key: "the-drowned-bell",
      scenes: [firstScene, bareScene],
    });

    expect(chapter).toEqual({
      key: "the-drowned-bell",
      title: "The Drowned Bell",
      summary: "**Night one.** The harbour goes quiet.",
      scenes: [firstScene, bareScene],
    });

    expect(chapterKindDefinition.fromDocumentItem(chapter)).toEqual({
      title: "The Drowned Bell",
      summary: "**Night one.** The harbour goes quiet.",
    });

    expect(
      chapter.scenes.map((scene) =>
        sceneKindDefinition.fromDocumentItem(scene, {
          npcIdByKey: new Map([["brother-anselm", "npc-1"]]),
          placeIdByKey: new Map([["saltmere-abbey", "place-1"]]),
          handoutIdByKey: new Map([["wanted-bell-thief", "handout-1"]]),
          threatIdByKey: new Map([["drowned-choir", "threat-1"]]),
          pictureIdByKey: new Map([["saltmere-harbour", "picture-1"]]),
        })
      )
    ).toEqual([firstSceneColumns, bareSceneColumns]);
  });

  it("maps a place's two pictures and its hex map background to picture references", () => {
    const twoPictureRow: PlaysetLocationTableRow = {
      ...placeRow,
      map: null,
      map_background_image_filename: "saltmere-map.png",
      picture_ids: ["picture-1", "picture-2"],
      map_background_picture_id: "picture-map",
    };

    const item = placeKindDefinition.toDocumentItem({
      row: twoPictureRow,
      key: "saltmere-abbey",
      pictureKeys: ["saltmere-harbour", "abbey-portrait"],
      backgroundPictureKey: "saltmere-map",
    });

    expect(item.pictures).toEqual(["saltmere-harbour", "abbey-portrait"]);
    expect(item.hexMap).toEqual({
      rows: 8,
      cols: 10,
      hexSize: 24,
      background: "saltmere-map",
      backgroundFit: "cover",
      strokeColor: "dark",
      shown: true,
      cells: [],
    });

    expect(
      placeKindDefinition.fromDocumentItem(item, {
        pictureIds: ["picture-1", "picture-2"],
        pictureFilenames: ["saltmere-harbour.jpg", "abbey-portrait.jpg"],
        backgroundPictureId: "picture-map",
        backgroundPictureFilename: "saltmere-map.jpg",
      })
    ).toMatchObject({
      image_filenames: ["saltmere-harbour.jpg", "abbey-portrait.jpg"],
      picture_ids: ["picture-1", "picture-2"],
      map_background_image_filename: "saltmere-map.jpg",
      map_background_picture_id: "picture-map",
    });

    for (const definition of [
      placeKindDefinition,
      npcKindDefinition,
      loreKindDefinition,
    ]) {
      expect(definition.references).toContainEqual({
        documentField: "pictures",
        rowField: "picture_ids",
        targetKind: "picture",
      });
    }
    expect(placeKindDefinition.references).toContainEqual({
      documentField: "hexMap.background",
      rowField: "map_background_picture_id",
      targetKind: "picture",
    });
  });

  it("looks kinds up by id and lists them in the copy steps' dependency order", () => {
    for (const id of [
      "picture",
      "place",
      "npc",
      "lore",
      "random-table",
      "handout",
      "threat",
      "chapter",
      "scene",
    ] as const) {
      expect(getAdventureKindDefinition(id)?.id).toBe(id);
    }
    expect(getAdventureKindDefinition("no-such-kind")).toBeUndefined();
    expect(adventureKindDefinitions.map((kind) => kind.id)).toEqual([
      "picture",
      "place",
      "npc",
      "lore",
      "random-table",
      "handout",
      "threat",
      "chapter",
      "scene",
    ]);
  });
});
