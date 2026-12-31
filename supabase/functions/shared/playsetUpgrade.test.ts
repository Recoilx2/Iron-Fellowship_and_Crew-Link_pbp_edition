// @vitest-environment jsdom
/**
 * Unit tests for the old playset export upgrade (#808, format section
 * 11): a `playset.json` the old app exporter wrote (`schemaVersion: 1`)
 * becomes the adventure document. Seam: `upgradePlaysetExport` over
 * the invented "The Drowned Bell" old export below, built with the
 * upgrade module's own copy of the old export type, reached also
 * through the package reader's `playset.json` dispatch. Fixture notes
 * are built with the app's existing Markdown→Yjs note converter, so
 * the upgrade's Yjs→Markdown reading is checked against real stored
 * bytes. What this catches: keys from names (numbered repeats), every
 * id→key rewrite (parents, last-seen, hex cells, pictures), the stray
 * hex id dropped with type and colour kept, shared→hidden and shared
 * table→gmOnly, pictures and the map background, and plot steps as
 * the "Story" chapter's scenes in order. What it misses: a `playset.json`
 * whose rows do not read as their old shapes beyond the version check
 * (the old importer's row guards), and package checks after the
 * upgrade (later reader steps).
 */
import { describe, expect, it } from "vitest";

import { encodeNoteContent } from "../../../src/api-calls/notes/noteContent";
import { markdownToYjsUpdate } from "../../../src/services/export/markdownToYjs";
import { readPackageManifest } from "./packageReader";
import {
  upgradePlaysetExport,
  type PlaysetExportDocument,
} from "./playsetUpgrade";

const AT = "2027-01-03T00:00:00.000Z";

const note = (markdown: string) => ({
  contentBase64: encodeNoteContent(markdownToYjsUpdate(markdown)),
});

/** The invented old export: the app's schema-v1 playset shape. */
const oldExport: PlaysetExportDocument = {
  schemaVersion: 1,
  playset: {
    id: "playset-1",
    name: "The Drowned Bell",
    description: "A coastal mystery for two to four players.",
    introduction:
      "The bell of Saltmere Abbey has rung beneath the waves for three nights.",
    content_filter: {
      presetId: "no-supernatural",
      lines: ["!asset:starforged/**"],
    },
  },
  locations: [
    {
      id: "loc-harbour",
      playset_id: "playset-1",
      name: "Saltmere Harbour",
      parent_location_id: null,
      image_filenames: ["harbour.jpg"],
      icon: { name: "anchor" },
      shared_with_players: true,
      character_bonds: {},
      type: "settlement",
      fields: { population: "400" },
      map: {
        "0": {
          "0": {
            type: "location",
            background: { color: "water" },
            locationIds: ["loc-harbour", "loc-abbey", "loc-stray"],
          },
          "1": { type: "path", background: { color: "dirt" } },
        },
        "1": {
          "2": { background: { color: "sand" } },
        },
        "3": {
          "3": {},
        },
      },
      map_rows: 8,
      map_cols: 10,
      map_hex_size: 24,
      map_background_image_filename: "harbour-map.jpg",
      map_background_image_fit: "cover",
      map_stroke_color: "dark",
      show_map: true,
      created_at: AT,
      updated_at: AT,
      gmDetails: {
        location_id: "loc-harbour",
        fields: { "tide-ledger": "waterlogged" },
        descriptor: "Grey and harbour-proud",
        trouble: "The tide no longer goes out.",
        location_features: "Old bell tower",
        updated_at: AT,
      },
      publicNote: note("A grey fishing town under a **ruined abbey**."),
      gmOnlyNote: note("Only the keeper knows the ledger is waterlogged."),
      images: [
        "images/locations/loc-harbour/harbour.jpg",
        "images/locations/loc-harbour/harbour-map.jpg",
      ],
    },
    {
      id: "loc-abbey",
      playset_id: "playset-1",
      name: "Saltmere Abbey",
      parent_location_id: "loc-harbour",
      image_filenames: [],
      icon: null,
      shared_with_players: false,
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
      created_at: AT,
      updated_at: AT,
      gmDetails: null,
      publicNote: null,
      gmOnlyNote: { contentBase64: null },
      images: [],
    },
  ],
  npcs: [
    {
      id: "npc-anselm",
      playset_id: "playset-1",
      name: "Brother Anselm",
      image_filenames: ["anselm.png"],
      icon: null,
      shared_with_players: false,
      pronouns: "he/him",
      species: "human",
      last_location_id: "loc-harbour",
      character_connections: {},
      character_bonds: {},
      character_bond_progress: {},
      rank: "dangerous",
      callsign: null,
      voice: "Whispers, never finishes a sentence",
      created_at: AT,
      updated_at: AT,
      gmDetails: {
        npc_id: "npc-anselm",
        goal: "To keep the bell silent, whatever it costs",
        role: "Bell-keeper",
        descriptor: "Stooped and patient",
        disposition: "Gentle until crossed",
        activity: "Tending the bell",
        first_look: "A keeper with salt in his beard",
        revealed_aspect: "He hears the choir",
        updated_at: AT,
      },
      publicNote: note("Keeper of the drowned bell."),
      gmOnlyNote: note("He knows what the bell calls."),
      images: ["images/npcs/npc-anselm/anselm.png"],
    },
  ],
  lore: [
    {
      id: "lore-tide",
      playset_id: "playset-1",
      name: "The Tide Ledger",
      image_filenames: [],
      icon: null,
      shared_with_players: true,
      tags: ["harbour", "bell"],
      created_at: AT,
      updated_at: AT,
      publicNote: note(
        "The ledger records every tide since the abbey drowned."
      ),
      gmOnlyNote: note("The last page is in a hand no one knows."),
      images: [],
    },
    {
      id: "lore-tide-again",
      playset_id: "playset-1",
      name: "The Tide Ledger",
      image_filenames: [],
      icon: null,
      shared_with_players: false,
      tags: [],
      created_at: AT,
      updated_at: AT,
      publicNote: null,
      gmOnlyNote: null,
      images: [],
    },
  ],
  randomTables: [
    {
      id: "tbl-weather",
      playset_id: "playset-1",
      name: "Coast Weather",
      shared_with_players: true,
      die_size: 6,
      rows: [
        { low: 1, high: 3, result: "Fog off the water" },
        { low: 4, high: 6, result: "A squall from the north" },
      ],
      created_at: AT,
      updated_at: AT,
    },
    {
      id: "tbl-omen",
      playset_id: "playset-1",
      name: "Omen",
      shared_with_players: false,
      die_size: null,
      rows: [{ low: 1, high: 100, result: "Nothing stirs." }],
      created_at: AT,
      updated_at: AT,
    },
  ],
  plotSteps: [
    {
      id: "step-1",
      playset_id: "playset-1",
      title: "Arrival at Saltmere",
      summary: "The party meets Brother Anselm at the harbour.",
      details: "Anselm knows more than he says.",
      sort_order: 0,
      done: true,
      created_at: AT,
      updated_at: AT,
    },
    {
      id: "step-2",
      playset_id: "playset-1",
      title: "The bell under the waves",
      summary: "The party hears the bell toll beneath the harbour.",
      details: "The choir marks menace if the party tarries.",
      sort_order: 1,
      done: false,
      created_at: AT,
      updated_at: AT,
    },
    {
      id: "step-3",
      playset_id: "playset-1",
      title: "Ringing the bell",
      summary: "The party decides whether to ring or silence the bell.",
      details: "Ringing it wakes the drowned choir.",
      sort_order: 2,
      done: false,
      created_at: AT,
      updated_at: AT,
    },
  ],
};

const FILE_PATHS = [
  "playset.json",
  "images/locations/loc-harbour/harbour.jpg",
  "images/locations/loc-harbour/harbour-map.jpg",
  "images/npcs/npc-anselm/anselm.png",
];

describe("upgradePlaysetExport", () => {
  it("upgrades the old export to the adventure document, key and reference for key", () => {
    const result = upgradePlaysetExport(oldExport, FILE_PATHS);

    expect(result).not.toHaveProperty("problems");
    if (!("document" in result)) throw new Error("expected a document");
    const { document } = result;

    expect(document).toEqual({
      formatVersion: 1,
      adventure: {
        name: "The Drowned Bell",
        description: "A coastal mystery for two to four players.",
        introduction:
          "The bell of Saltmere Abbey has rung beneath the waves for three nights.",
        useSettingTruths: false,
        contentFilter: {
          presetId: "no-supernatural",
          lines: ["!asset:starforged/**"],
        },
      },
      books: [],
      pictures: [
        {
          key: "harbour",
          file: "images/locations/loc-harbour/harbour.jpg",
          caption: "",
          tags: [],
          kind: "other",
          hidden: true,
        },
        {
          key: "harbour-map",
          file: "images/locations/loc-harbour/harbour-map.jpg",
          caption: "",
          tags: [],
          kind: "map",
          hidden: true,
        },
        {
          key: "anselm",
          file: "images/npcs/npc-anselm/anselm.png",
          caption: "",
          tags: [],
          kind: "other",
          hidden: true,
        },
      ],
      places: [
        {
          key: "saltmere-harbour",
          name: "Saltmere Harbour",
          description: "A grey fishing town under a **ruined abbey**.",
          gmNotes: "Only the keeper knows the ledger is waterlogged.",
          descriptor: "Grey and harbour-proud",
          trouble: "The tide no longer goes out.",
          features: "Old bell tower",
          pictures: ["harbour"],
          hexMap: {
            rows: 8,
            cols: 10,
            hexSize: 24,
            background: "harbour-map",
            backgroundFit: "cover",
            strokeColor: "dark",
            shown: true,
            cells: [
              {
                row: 0,
                col: 0,
                type: "location",
                color: "water",
                places: ["saltmere-harbour", "saltmere-abbey"],
              },
              { row: 0, col: 1, type: "path", color: "dirt", places: [] },
              { row: 1, col: 2, color: "sand", places: [] },
            ],
          },
          hidden: false,
          app: {
            type: "settlement",
            icon: { name: "anchor" },
            fields: { population: "400" },
            gmFields: { "tide-ledger": "waterlogged" },
          },
        },
        {
          key: "saltmere-abbey",
          name: "Saltmere Abbey",
          parent: "saltmere-harbour",
          description: "",
          gmNotes: "",
          descriptor: "",
          trouble: "",
          features: "",
          pictures: [],
          hidden: true,
        },
      ],
      npcs: [
        {
          key: "brother-anselm",
          name: "Brother Anselm",
          rank: "dangerous",
          role: "Bell-keeper",
          wants: "To keep the bell silent, whatever it costs",
          voice: "Whispers, never finishes a sentence",
          pronouns: "he/him",
          species: "human",
          callsign: "",
          descriptor: "Stooped and patient",
          disposition: "Gentle until crossed",
          activity: "Tending the bell",
          firstLook: "A keeper with salt in his beard",
          revealedAspect: "He hears the choir",
          lastSeenAt: "saltmere-harbour",
          description: "Keeper of the drowned bell.",
          gmNotes: "He knows what the bell calls.",
          pictures: ["anselm"],
          hidden: true,
        },
      ],
      lore: [
        {
          key: "the-tide-ledger",
          name: "The Tide Ledger",
          tags: ["harbour", "bell"],
          text: "The ledger records every tide since the abbey drowned.",
          gmNotes: "The last page is in a hand no one knows.",
          pictures: [],
          hidden: false,
        },
        {
          key: "the-tide-ledger-2",
          name: "The Tide Ledger",
          tags: [],
          text: "",
          gmNotes: "",
          pictures: [],
          hidden: true,
        },
      ],
      tables: [
        {
          key: "coast-weather",
          name: "Coast Weather",
          die: 6,
          gmOnly: false,
          rows: [
            { low: 1, high: 3, result: "Fog off the water" },
            { low: 4, high: 6, result: "A squall from the north" },
          ],
        },
        {
          key: "omen",
          name: "Omen",
          die: 100,
          gmOnly: true,
          rows: [{ low: 1, high: 100, result: "Nothing stirs." }],
        },
      ],
      handouts: [],
      threats: [],
      chapters: [
        {
          key: "story",
          title: "Story",
          summary: "",
          scenes: [
            {
              key: "arrival-at-saltmere",
              title: "Arrival at Saltmere",
              opening: "",
              stakes: "",
              intent: "The party meets Brother Anselm at the harbour.",
              npcs: [],
              places: [],
              handouts: [],
              threats: [],
              pictures: [],
              notes: "Anselm knows more than he says.",
            },
            {
              key: "the-bell-under-the-waves",
              title: "The bell under the waves",
              opening: "",
              stakes: "",
              intent: "The party hears the bell toll beneath the harbour.",
              npcs: [],
              places: [],
              handouts: [],
              threats: [],
              pictures: [],
              notes: "The choir marks menace if the party tarries.",
            },
            {
              key: "ringing-the-bell",
              title: "Ringing the bell",
              opening: "",
              stakes: "",
              intent: "The party decides whether to ring or silence the bell.",
              npcs: [],
              places: [],
              handouts: [],
              threats: [],
              pictures: [],
              notes: "Ringing it wakes the drowned choir.",
            },
          ],
        },
      ],
    });

    // Done flags are dropped with the plot steps.
    for (const scene of document.chapters[0]?.scenes ?? []) {
      expect(scene).not.toHaveProperty("done");
    }
    // The stray hex id names no place in the zip and is gone.
    expect(JSON.stringify(document)).not.toContain("loc-stray");
  });

  it("returns the upgraded document through the reader's playset.json dispatch", () => {
    const result = readPackageManifest({
      manifestPath: "playset.json",
      manifestText: JSON.stringify(oldExport),
      filePaths: FILE_PATHS,
    });

    expect(result).not.toHaveProperty("problems");
    if (!("document" in result)) throw new Error("expected a document");
    expect(result.document.chapters).toEqual([
      {
        key: "story",
        title: "Story",
        summary: "",
        scenes: [
          expect.objectContaining({
            key: "arrival-at-saltmere",
            title: "Arrival at Saltmere",
          }),
          expect.objectContaining({
            key: "the-bell-under-the-waves",
            title: "The bell under the waves",
          }),
          expect.objectContaining({
            key: "ringing-the-bell",
            title: "Ringing the bell",
          }),
        ],
      },
    ]);
    expect(result.document.places[0]?.hidden).toBe(false);
    expect(result.document.lore[0]?.hidden).toBe(false);
  });

  it("reads a rich note back to the Markdown the existing converter writes", () => {
    // The expected text is the existing Yjs→Markdown converter's own
    // output for these stored bytes (its round-trip tests pin the same
    // shapes), so the upgrade's serializer is held to it, feature by
    // feature: heading, bold, italic, nested list, blockquote, code
    // block, hard break, link and inline code.
    const rich = [
      "## The tide ledger",
      "",
      "The bell **rings** and the *choir* answers.",
      "",
      "- First toll",
      "- Second toll",
      "  - Nested toll",
      "",
      "> The keeper whispers.",
      "",
      "```",
      "tide out",
      "```",
      "",
      "First line\\",
      "second line with [the abbey](https://example.invalid/abbey) and `rope`.",
    ].join("\n");

    const result = upgradePlaysetExport(
      {
        ...oldExport,
        locations: [],
        npcs: [],
        lore: [
          {
            ...oldExport.lore[0],
            publicNote: note(rich),
            gmOnlyNote: null,
            images: [],
          },
        ],
        randomTables: [],
        plotSteps: [],
      },
      FILE_PATHS
    );

    if (!("document" in result)) throw new Error("expected a document");
    expect(result.document.lore[0]?.text).toBe(rich);
  });

  it("reports a problem for an unsupported playset schema version", () => {
    expect(
      upgradePlaysetExport({ ...oldExport, schemaVersion: 2 }, FILE_PATHS)
    ).toEqual({
      problems: ["playset.json: unsupported schema version 2."],
    });
  });

  it("reports duplicated random table ids instead of emitting the key twice", () => {
    const [table] = oldExport.randomTables;
    expect(
      upgradePlaysetExport(
        { ...oldExport, randomTables: [table, table] },
        FILE_PATHS
      )
    ).toEqual({
      problems: [
        "playset.json has two random tables with the same id: tbl-weather",
      ],
    });
  });
});
