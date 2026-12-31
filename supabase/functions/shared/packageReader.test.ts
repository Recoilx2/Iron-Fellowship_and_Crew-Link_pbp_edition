/**
 * Unit tests for the package reader (#807, first step of format v1):
 * the version 1 manifest becomes the adventure document, or problems
 * come back as plain messages in section 10 style.
 *
 * Seam: `readPackageManifest` over the invented "The Drowned Bell"
 * fixture package (supabase/tests/fixtures/the-drowned-bell) and small
 * mutations of it — the document or the exact problem strings out.
 * What this catches: every kind read with the format's defaults filled
 * in, `x-` fields dropped, the exact messages for a bad rank, an
 * unknown field, a missing required name and invalid JSON, the
 * "and N more" cut at 50, and the formatVersion 2 refusal. What it
 * misses: package checks beyond the schema and file checking (later
 * tickets); the old playset upgrade's full behaviour is pinned in
 * playsetUpgrade.test.ts.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { readPackageManifest } from "./packageReader";

const fixtureText = () =>
  readFileSync(
    new URL(
      "../../tests/fixtures/the-drowned-bell/adventure.json",
      import.meta.url,
    ),
    "utf8",
  );

const FILE_PATHS = [
  "adventure.json",
  "books/main.md",
  "pictures/saltmere-harbour.jpg",
  "pictures/brother-anselm.png",
  "pictures/letter-from-the-abbot.jpg",
];

const read = (manifest: unknown) =>
  readPackageManifest({
    manifestPath: "adventure.json",
    manifestText:
      typeof manifest === "string" ? manifest : JSON.stringify(manifest),
    filePaths: FILE_PATHS,
  });

/** A fresh parsed copy of the fixture manifest to mutate per test. */
const fixtureManifest = () => JSON.parse(fixtureText()) as Record<string, unknown>;

describe("readPackageManifest", () => {
  it("reads the Drowned Bell fixture into a document with every kind and the defaults filled in", () => {
    const result = read(fixtureText());

    expect(result).not.toHaveProperty("problems");
    if (!("document" in result)) throw new Error("expected a document");

    const { document } = result;
    expect(document.formatVersion).toBe(1);
    expect(document.adventure).toEqual({
      name: "The Drowned Bell",
      description: "A coastal mystery for two to four players.",
      introduction:
        "The bell of Saltmere Abbey has rung beneath the waves for three nights.",
      suggestedRuleset: { id: "classic", name: "Ironsworn" },
      useSettingTruths: true,
    });
    expect(document.books).toEqual([
      { key: "main", title: "The Drowned Bell", file: "books/main.md" },
    ]);
    // The abbot's letter picture leaves its optional fields out in the
    // fixture: pin the defaults it comes back with.
    expect(document.pictures).toContainEqual({
      key: "abbot-letter",
      file: "pictures/letter-from-the-abbot.jpg",
      caption: "",
      tags: [],
      kind: "other",
      hidden: true,
    });
    expect(document.places).toContainEqual({
      key: "abbey",
      name: "Saltmere Abbey",
      parent: "saltmere",
      description: "",
      gmNotes: "",
      descriptor: "",
      trouble: "",
      features: "",
      pictures: [],
      hidden: true,
    });
    const saltmere = document.places.find((place) => place.key === "saltmere");
    expect(saltmere?.hidden).toBe(false);
    expect(saltmere?.hexMap).toEqual({
      rows: 8,
      cols: 10,
      background: "harbour-map",
      cells: [
        {
          row: 3,
          col: 4,
          type: "location",
          color: "water",
          places: ["abbey"],
        },
      ],
    });
    // Mayor Oka is a bare {key, name} in the fixture.
    expect(document.npcs).toContainEqual({
      key: "mayor-oka",
      name: "Mayor Oka",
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
      hidden: true,
    });
    expect(document.npcs[0]).toMatchObject({
      key: "anselm",
      rank: "dangerous",
      lastSeenAt: "abbey",
      pictures: ["anselm"],
    });
    expect(document.lore).toContainEqual({
      key: "tide-ledger",
      name: "The Tide Ledger",
      tags: [],
      text: "",
      gmNotes: "",
      pictures: [],
      hidden: true,
    });
    // The omen table leaves die and gmOnly out in the fixture.
    expect(document.tables).toContainEqual({
      key: "omen",
      name: "Omen",
      die: 100,
      gmOnly: true,
      rows: [{ low: 1, high: 100, result: "Nothing stirs." }],
    });
    expect(document.handouts).toContainEqual({
      key: "tide-chart",
      title: "Tide chart",
      text: "",
      picture: "harbour-map",
      hidden: true,
    });
    // The salt witch leaves her rank (and the rest) out in the fixture:
    // threats default to rank dangerous with no menace marked.
    expect(document.threats).toContainEqual({
      key: "salt-witch",
      name: "The Salt Witch",
      rank: "dangerous",
      goal: "",
      description: "",
      whenFull: "",
      notes: "",
      menaceTicks: 0,
      pictures: [],
      hidden: true,
    });
    const scenes = document.chapters[0]?.scenes ?? [];
    expect(scenes[0]).toMatchObject({
      key: "harbour",
      npcs: ["anselm"],
      passage: { section: "the-harbour-at-dusk" },
    });
    expect(scenes[1]).toEqual({
      key: "bell-tower",
      title: "The bell tower",
      opening: "",
      stakes: "",
      intent: "",
      npcs: [],
      places: [],
      handouts: [],
      threats: [],
      pictures: [],
      passage: { book: "main", section: "rumours" },
      notes: "",
    });
    expect(document.chapters[1]).toEqual({
      key: "aftermath",
      title: "Aftermath",
      summary: "",
      scenes: [],
    });
    // x- extension fields are dropped everywhere they appear.
    expect(JSON.stringify(document)).not.toContain("x-fixture-note");
  });

  it("returns the exact section 10 message for a bad rank, and no document", () => {
    const manifest = fixtureManifest();
    const npcs = manifest.npcs as Array<Record<string, unknown>>;
    npcs[0] = { ...npcs[0], rank: "mighty" };

    const result = read(manifest);

    expect(result).toEqual({
      problems: [
        'adventure.json: npcs[0] "anselm" (Brother Anselm): rank must be one of troublesome, dangerous, formidable, extreme, epic.',
      ],
    });
  });

  it("returns the exact message for an unknown field", () => {
    const manifest = fixtureManifest();
    const npcs = manifest.npcs as Array<Record<string, unknown>>;
    npcs[0] = { ...npcs[0], stake: "high" };

    expect(read(manifest)).toEqual({
      problems: [
        'adventure.json: npcs[0] "anselm" (Brother Anselm): stake is not a known field.',
      ],
    });
  });

  it("returns the exact message for a missing required name", () => {
    const manifest = fixtureManifest();
    const npcs = manifest.npcs as Array<Record<string, unknown>>;
    const withoutName: Record<string, unknown> = { ...(npcs[0] ?? {}) };
    delete withoutName.name;
    npcs[0] = withoutName;

    expect(read(manifest)).toEqual({
      problems: ['adventure.json: npcs[0] "anselm": name is required.'],
    });
  });

  it("returns the exact message for invalid JSON", () => {
    expect(read("{ not json")).toEqual({
      problems: ["adventure.json: this file is not valid JSON."],
    });
  });

  it("lists 50 problems then 'and N more'", () => {
    const npcs = Array.from({ length: 55 }, (_, index) => ({
      key: `npc-${index}`,
      name: `NPC ${index}`,
      rank: "mighty",
    }));
    const result = read({
      format: "adventure-package",
      formatVersion: 1,
      adventure: { name: "Many NPCs" },
      npcs,
    });

    if (!("problems" in result)) throw new Error("expected problems");
    expect(result.problems).toHaveLength(51);
    expect(result.problems[0]).toBe(
      'adventure.json: npcs[0] "npc-0" (NPC 0): rank must be one of troublesome, dangerous, formidable, extreme, epic.',
    );
    expect(result.problems[49]).toBe(
      'adventure.json: npcs[49] "npc-49" (NPC 49): rank must be one of troublesome, dangerous, formidable, extreme, epic.',
    );
    expect(result.problems[50]).toBe("and 5 more");
  });

  it("names the fields a handout needs when it has neither text nor picture", () => {
    const manifest = fixtureManifest();
    const handouts = manifest.handouts as Array<Record<string, unknown>>;
    handouts[0] = { key: "empty", title: "Empty" };

    expect(read(manifest)).toEqual({
      problems: [
        'adventure.json: handouts[0] "empty" (Empty): text or picture is required.',
      ],
    });
  });

  it("names a scene and its nested field for a problem inside its outcomes", () => {
    const manifest = fixtureManifest();
    const chapters = manifest.chapters as Array<Record<string, unknown>>;
    const scenes = chapters[0]?.scenes as Array<Record<string, unknown>>;
    scenes[0] = {
      ...scenes[0],
      outcomes: { win: "They make it.", stake: "high" },
    };

    expect(read(manifest)).toEqual({
      problems: [
        'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): outcomes.stake is not a known field.',
      ],
    });
  });

  it("names a root unknown field without an item", () => {
    const manifest = fixtureManifest();
    manifest.stake = "high";

    expect(read(manifest)).toEqual({
      problems: ["adventure.json: stake is not a known field."],
    });
  });

  it("refuses formatVersion 2 with the exact message", () => {
    const manifest = fixtureManifest();
    manifest.formatVersion = 2;

    expect(read(manifest)).toEqual({
      problems: [
        "This package uses format version 2; this app reads versions up to 1. Update the app, or export the package again from a version that matches.",
      ],
    });

    // A fractional version is no newer version to name: the schema's
    // whole-number check reports it instead.
    manifest.formatVersion = 1.5;
    expect(read(manifest)).toEqual({
      problems: ["adventure.json: formatVersion must be 1."],
    });
  });

  it("refuses an unknown format", () => {
    const manifest = fixtureManifest();
    manifest.format = "something-else";

    expect(read(manifest)).toEqual({
      problems: ['adventure.json: unknown format "something-else".'],
    });
  });

  it("upgrades an old playset.json instead of reading it as a manifest", () => {
    const result = readPackageManifest({
      manifestPath: "playset.json",
      manifestText: JSON.stringify({
        schemaVersion: 1,
        playset: {
          id: "playset-1",
          name: "The Drowned Bell",
          description: "",
          introduction: "",
          content_filter: {},
        },
        locations: [],
        npcs: [],
        lore: [],
        randomTables: [],
        plotSteps: [
          {
            id: "step-1",
            playset_id: "playset-1",
            title: "Arrival at Saltmere",
            summary: "The party meets Brother Anselm.",
            details: "Anselm knows more than he says.",
            sort_order: 0,
            done: true,
            created_at: "2027-01-03T00:00:00.000Z",
            updated_at: "2027-01-03T00:00:00.000Z",
          },
        ],
      }),
      filePaths: ["playset.json"],
    });

    expect(result).not.toHaveProperty("problems");
    if (!("document" in result)) throw new Error("expected a document");
    expect(result.document.adventure.name).toBe("The Drowned Bell");
    expect(result.document.chapters).toEqual([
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
            intent: "The party meets Brother Anselm.",
            npcs: [],
            places: [],
            handouts: [],
            threats: [],
            pictures: [],
            notes: "Anselm knows more than he says.",
          },
        ],
      },
    ]);
  });
});
