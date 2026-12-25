import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectAsyncIterable } from "../../__tests__/testUtils";

const mocks = vi.hoisted(() => ({
  getPlaysetRow: vi.fn(),
  listPlaysetLocations: vi.fn(),
  listPlaysetNPCs: vi.fn(),
  listPlaysetLore: vi.fn(),
  listPlaysetRandomTables: vi.fn(),
  listPlaysetPlotSteps: vi.fn(),
  downloadPlaysetImageBytes: vi.fn(),
}));

vi.mock("api-calls/playsets/getPlaysetRow", () => ({
  getPlaysetRow: mocks.getPlaysetRow,
}));
vi.mock("api-calls/playsets/listPlaysetLocations", () => ({
  listPlaysetLocations: mocks.listPlaysetLocations,
}));
vi.mock("api-calls/playsets/listPlaysetNPCs", () => ({
  listPlaysetNPCs: mocks.listPlaysetNPCs,
}));
vi.mock("api-calls/playsets/listPlaysetLore", () => ({
  listPlaysetLore: mocks.listPlaysetLore,
}));
vi.mock("api-calls/playsets/playsetRandomTables", () => ({
  listPlaysetRandomTables: mocks.listPlaysetRandomTables,
}));
vi.mock("api-calls/playsets/playsetPlotSteps", () => ({
  listPlaysetPlotSteps: mocks.listPlaysetPlotSteps,
}));
vi.mock("api-calls/playsets/playsetImages", () => ({
  downloadPlaysetImageBytes: mocks.downloadPlaysetImageBytes,
}));

import { PlaysetExporter } from "../exportPlayset";

const T = "2026-12-20T00:00:00.000Z";

function seedMocks() {
  mocks.getPlaysetRow.mockResolvedValue({
    id: "playset-1",
    name: "Harbour Playset",
    creator: "user-1",
    description: "A starter harbour.",
    introduction: "Welcome aboard.",
    content_filter: { assets: [] },
    created_at: T,
    updated_at: T,
  });
  mocks.listPlaysetLocations.mockResolvedValue([
    {
      location: {
        id: "loc-1",
        playset_id: "playset-1",
        name: "Harbour Town",
        parent_location_id: null,
        image_filenames: ["harbour.png"],
        icon: null,
        shared_with_players: true,
        character_bonds: {},
        type: "settlement",
        fields: { danger: "low" },
        map: { "0": { "0": { type: "path" } } },
        map_rows: 1,
        map_cols: 1,
        map_hex_size: 20,
        map_background_image_filename: "map.png",
        map_background_image_fit: "contain",
        map_stroke_color: null,
        show_map: true,
        created_at: T,
        updated_at: T,
      },
      gmDetails: {
        location_id: "loc-1",
        fields: { trouble: "Storm" },
        descriptor: "A busy harbour",
        trouble: "The tide floods",
        location_features: "Old lighthouse",
        updated_at: T,
      },
      publicNote: {
        note: { id: "note-loc-public" },
        content: new Uint8Array([1, 2, 3]),
      },
      gmOnlyNote: {
        note: { id: "note-loc-gm" },
        content: new Uint8Array([4, 5]),
      },
    },
  ]);
  mocks.listPlaysetNPCs.mockResolvedValue([
    {
      npc: {
        id: "npc-1",
        playset_id: "playset-1",
        name: "Miri",
        image_filenames: ["portrait.png"],
        icon: null,
        shared_with_players: false,
        pronouns: "she/her",
        species: null,
        last_location_id: "loc-1",
        character_connections: {},
        character_bonds: {},
        character_bond_progress: {},
        rank: "Keeper",
        callsign: null,
        voice: "Low and unhurried",
        created_at: T,
        updated_at: T,
      },
      gmDetails: {
        npc_id: "npc-1",
        goal: "Keep lights lit",
        role: "Harbour master",
        descriptor: null,
        disposition: null,
        activity: null,
        first_look: null,
        revealed_aspect: "Once a pirate",
        updated_at: T,
      },
      publicNote: undefined,
      gmOnlyNote: {
        note: { id: "note-npc-gm" },
        content: null,
      },
    },
  ]);
  mocks.listPlaysetLore.mockResolvedValue([
    {
      lore: {
        id: "lore-1",
        playset_id: "playset-1",
        name: "The Sunken Vault",
        image_filenames: ["vault.png"],
        icon: null,
        shared_with_players: true,
        tags: ["harbour"],
        created_at: T,
        updated_at: T,
      },
      publicNote: {
        note: { id: "note-lore-public" },
        content: new Uint8Array([9]),
      },
      gmOnlyNote: undefined,
    },
  ]);
  mocks.listPlaysetRandomTables.mockResolvedValue([
    {
      id: "table-1",
      playset_id: "playset-1",
      name: "Weather",
      shared_with_players: false,
      die_size: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
      created_at: T,
      updated_at: T,
    },
  ]);
  mocks.listPlaysetPlotSteps.mockResolvedValue([
    {
      id: "step-1",
      playset_id: "playset-1",
      title: "The tide floods",
      summary: "Water rises",
      details: "Miri knows a way up.",
      sort_order: 0,
      done: false,
      created_at: T,
      updated_at: T,
    },
  ]);
  mocks.downloadPlaysetImageBytes.mockImplementation(
    async (_playsetId: string, _itemId: string, filename: string) =>
      new Uint8Array([filename.length])
  );
}

describe("PlaysetExporter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedMocks();
  });

  it("writes playset.json with every content kind, GM details, notes as base64, sharing flags, filter and introduction, plus every image", async () => {
    const exporter = new PlaysetExporter({
      playsetId: "playset-1",
      userId: "user-1",
    });

    const files = await collectAsyncIterable(exporter.run());

    expect(files.map((file) => file.path)).toEqual([
      "playset.json",
      "images/locations/loc-1/harbour.png",
      "images/locations/loc-1/map.png",
      "images/npcs/npc-1/portrait.png",
      "images/lore/lore-1/vault.png",
    ]);
    // Image bytes are the stored bytes, downloaded per item folder.
    expect(mocks.downloadPlaysetImageBytes).toHaveBeenCalledWith(
      "playset-1",
      "loc-1",
      "harbour.png"
    );
    expect(files[1].contents).toEqual(new Uint8Array(["harbour.png".length]));
    expect(files[2].contents).toEqual(new Uint8Array(["map.png".length]));
    expect(files[3].contents).toEqual(new Uint8Array(["portrait.png".length]));
    expect(files[4].contents).toEqual(new Uint8Array(["vault.png".length]));

    const doc = JSON.parse(String(files[0].contents)) as Record<
      string,
      unknown
    >;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.playset).toMatchObject({
      id: "playset-1",
      name: "Harbour Playset",
      description: "A starter harbour.",
      introduction: "Welcome aboard.",
      content_filter: { assets: [] },
    });

    const locations = doc.locations as Array<Record<string, unknown>>;
    expect(locations).toHaveLength(1);
    expect(locations[0]).toMatchObject({
      id: "loc-1",
      name: "Harbour Town",
      shared_with_players: true,
      map_background_image_filename: "map.png",
      gmDetails: { descriptor: "A busy harbour", trouble: "The tide floods" },
      // [1,2,3] and [4,5] as base64 Yjs, as stored.
      publicNote: { contentBase64: "AQID" },
      gmOnlyNote: { contentBase64: "BAU=" },
      images: [
        "images/locations/loc-1/harbour.png",
        "images/locations/loc-1/map.png",
      ],
    });

    const npcs = doc.npcs as Array<Record<string, unknown>>;
    expect(npcs[0]).toMatchObject({
      id: "npc-1",
      last_location_id: "loc-1",
      shared_with_players: false,
      gmDetails: { role: "Harbour master", revealed_aspect: "Once a pirate" },
      publicNote: null,
      gmOnlyNote: { contentBase64: null },
      images: ["images/npcs/npc-1/portrait.png"],
    });

    const lore = doc.lore as Array<Record<string, unknown>>;
    expect(lore[0]).toMatchObject({
      id: "lore-1",
      shared_with_players: true,
      tags: ["harbour"],
      publicNote: { contentBase64: "CQ==" },
      gmOnlyNote: null,
      images: ["images/lore/lore-1/vault.png"],
    });

    expect(doc.randomTables).toEqual([
      expect.objectContaining({
        id: "table-1",
        name: "Weather",
        shared_with_players: false,
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      }),
    ]);
    expect(doc.plotSteps).toEqual([
      expect.objectContaining({
        id: "step-1",
        title: "The tide floods",
        details: "Miri knows a way up.",
        sort_order: 0,
        done: false,
      }),
    ]);
  });

  it("counts playset.json plus every image", async () => {
    const exporter = new PlaysetExporter({
      playsetId: "playset-1",
      userId: "user-1",
    });
    await expect(exporter.count()).resolves.toBe(5);
  });

  it("reads the playset once across count and run", async () => {
    const exporter = new PlaysetExporter({
      playsetId: "playset-1",
      userId: "user-1",
    });
    await exporter.count();
    await collectAsyncIterable(exporter.run());
    expect(mocks.getPlaysetRow).toHaveBeenCalledTimes(1);
    expect(mocks.listPlaysetLocations).toHaveBeenCalledTimes(1);
    expect(mocks.listPlaysetLore).toHaveBeenCalledTimes(1);
  });

  it("bundles a map background already listed as an image only once", async () => {
    // The seeded location view is the object the mock hands back, so
    // pointing its map background at its listed image exercises the
    // dedupe the exporter applies between the two lists.
    const views = (await mocks.listPlaysetLocations({
      playsetId: "playset-1",
    })) as Array<{ location: { map_background_image_filename: string | null } }>;
    views[0].location.map_background_image_filename = "harbour.png";

    const exporter = new PlaysetExporter({
      playsetId: "playset-1",
      userId: "user-1",
    });
    const files = await collectAsyncIterable(exporter.run());
    const paths = files.map((file) => file.path);
    expect(paths.filter((p) => p.endsWith("harbour.png"))).toHaveLength(1);
    expect(paths).not.toContain("images/locations/loc-1/map.png");
  });

  it("fails the export when an image download fails", async () => {
    mocks.downloadPlaysetImageBytes.mockRejectedValue(
      new Error("storage down")
    );
    const exporter = new PlaysetExporter({
      playsetId: "playset-1",
      userId: "user-1",
    });
    await expect(collectAsyncIterable(exporter.run())).rejects.toThrow(
      "storage down"
    );
  });

  it("refuses a non-creator instead of writing their playset", async () => {
    const exporter = new PlaysetExporter({
      playsetId: "playset-1",
      userId: "someone-else",
    });
    await expect(exporter.count()).rejects.toThrow(
      "Only the playset's creator can export it."
    );
    await expect(
      collectAsyncIterable(exporter.run())
    ).rejects.toThrow("Only the playset's creator can export it.");
  });

  it("yields nothing when the playset does not exist", async () => {
    mocks.getPlaysetRow.mockResolvedValue(undefined);
    const exporter = new PlaysetExporter({
      playsetId: "missing",
      userId: "user-1",
    });
    await expect(exporter.count()).resolves.toBe(0);
    await expect(collectAsyncIterable(exporter.run())).resolves.toEqual([]);
  });
});
