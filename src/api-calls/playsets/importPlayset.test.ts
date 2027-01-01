import { beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import {
  MAX_FILE_SIZE,
  MAX_FILE_SIZE_LABEL,
} from "api-calls/storage/imageLimits";

const mocks = vi.hoisted(() => ({
  createPlayset: vi.fn(),
  updatePlayset: vi.fn(),
  createPlaysetLocation: vi.fn(),
  updatePlaysetLocation: vi.fn(),
  createPlaysetNPC: vi.fn(),
  createPlaysetLore: vi.fn(),
  setPlaysetLocationGMDetails: vi.fn(),
  setPlaysetNPCGMDetails: vi.fn(),
  ensurePlaysetLocationNotes: vi.fn(),
  ensurePlaysetNPCNotes: vi.fn(),
  ensurePlaysetLoreNotes: vi.fn(),
  createPlaysetRandomTable: vi.fn(),
  createPlaysetPlotStep: vi.fn(),
  uploadPlaysetImageBytes: vi.fn(),
  deletePlayset: vi.fn(),
  writeSavedBytes: vi.fn(),
}));

vi.mock("./createPlayset", () => ({ createPlayset: mocks.createPlayset }));
vi.mock("./updatePlayset", () => ({ updatePlayset: mocks.updatePlayset }));
vi.mock("./createPlaysetLocation", () => ({
  createPlaysetLocation: mocks.createPlaysetLocation,
}));
vi.mock("./updatePlaysetLocation", () => ({
  updatePlaysetLocation: mocks.updatePlaysetLocation,
}));
vi.mock("./createPlaysetNPC", () => ({
  createPlaysetNPC: mocks.createPlaysetNPC,
}));
vi.mock("./createPlaysetLore", () => ({
  createPlaysetLore: mocks.createPlaysetLore,
}));
vi.mock("./setPlaysetLocationGMDetails", () => ({
  setPlaysetLocationGMDetails: mocks.setPlaysetLocationGMDetails,
}));
vi.mock("./setPlaysetNPCGMDetails", () => ({
  setPlaysetNPCGMDetails: mocks.setPlaysetNPCGMDetails,
}));
vi.mock("./ensurePlaysetLocationNotes", () => ({
  ensurePlaysetLocationNotes: mocks.ensurePlaysetLocationNotes,
}));
vi.mock("./ensurePlaysetNPCNotes", () => ({
  ensurePlaysetNPCNotes: mocks.ensurePlaysetNPCNotes,
}));
vi.mock("./ensurePlaysetLoreNotes", () => ({
  ensurePlaysetLoreNotes: mocks.ensurePlaysetLoreNotes,
}));
vi.mock("./playsetRandomTables", () => ({
  createPlaysetRandomTable: mocks.createPlaysetRandomTable,
}));
vi.mock("./playsetPlotSteps", () => ({
  createPlaysetPlotStep: mocks.createPlaysetPlotStep,
}));
vi.mock("./playsetImages", () => ({
  uploadPlaysetImageBytes: mocks.uploadPlaysetImageBytes,
}));
vi.mock("./deletePlayset", () => ({ deletePlayset: mocks.deletePlayset }));
vi.mock("api-calls/notes/noteDocument", () => ({
  noteDocumentStore: { writeSavedBytes: mocks.writeSavedBytes },
  playsetNoteRef: (id: string) => ({ kind: "playset", id }),
}));

import {
  importPlaysetZip,
  MAX_PLAYSET_ZIP_SIZE,
  MAX_PLAYSET_ZIP_SIZE_LABEL,
} from "./importPlayset";

const T = "2026-12-20T00:00:00.000Z";

function seedMocks() {
  mocks.createPlayset.mockResolvedValue({
    id: "new-playset",
    name: "Harbour Playset",
    creator: "importer-1",
    description: "",
    introduction: "",
    content_filter: {},
    created_at: T,
    updated_at: T,
  });
  mocks.updatePlayset.mockResolvedValue({
    id: "new-playset",
    name: "Harbour Playset",
    creator: "importer-1",
    description: "A starter harbour.",
    introduction: "Welcome aboard.",
    content_filter: { lines: ["assets:storm"] },
    created_at: T,
    updated_at: T,
  });
  let locationSeq = 0;
  mocks.createPlaysetLocation.mockImplementation(async (params: unknown) => {
    locationSeq += 1;
    return { id: `new-loc-${locationSeq}`, ...(params as object) };
  });
  mocks.updatePlaysetLocation.mockResolvedValue({});
  mocks.createPlaysetNPC.mockImplementation(async (params: unknown) => ({
    id: "new-npc-1",
    ...(params as object),
  }));
  mocks.createPlaysetLore.mockImplementation(async (params: unknown) => ({
    id: "new-lore-1",
    ...(params as object),
  }));
  mocks.setPlaysetLocationGMDetails.mockResolvedValue({});
  mocks.setPlaysetNPCGMDetails.mockResolvedValue({});
  mocks.ensurePlaysetLocationNotes.mockResolvedValue({
    publicNoteId: "loc-public-note",
    gmNoteId: "loc-gm-note",
  });
  mocks.ensurePlaysetNPCNotes.mockResolvedValue({
    publicNoteId: "npc-public-note",
    gmNoteId: "npc-gm-note",
  });
  mocks.ensurePlaysetLoreNotes.mockResolvedValue({
    publicNoteId: "lore-public-note",
    gmNoteId: "lore-gm-note",
  });
  mocks.createPlaysetRandomTable.mockResolvedValue({ id: "new-table-1" });
  mocks.createPlaysetPlotStep.mockResolvedValue({ id: "new-step-1" });
  mocks.uploadPlaysetImageBytes.mockResolvedValue(undefined);
  mocks.deletePlayset.mockResolvedValue(undefined);
  mocks.writeSavedBytes.mockResolvedValue(undefined);
}

function exportDocument(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    playset: {
      id: "playset-1",
      name: "Harbour Playset",
      description: "A starter harbour.",
      introduction: "Welcome aboard.",
      content_filter: { lines: ["assets:storm"] },
    },
    locations: [
      {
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
        map: {
          "0": {
            "0": {
              type: "path",
              locationIds: ["loc-1", "loc-2", "loc-ghost"],
            },
          },
        },
        map_rows: 1,
        map_cols: 1,
        map_hex_size: 20,
        map_background_image_filename: "map.png",
        map_background_image_fit: "contain",
        map_stroke_color: null,
        show_map: true,
        created_at: T,
        updated_at: T,
        gmDetails: {
          location_id: "loc-1",
          fields: { trouble: "Storm" },
          descriptor: "A busy harbour",
          trouble: "The tide floods",
          location_features: "Old lighthouse",
          updated_at: T,
        },
        publicNote: { contentBase64: "AQID" },
        gmOnlyNote: { contentBase64: "BAU=" },
        images: [
          "images/locations/loc-1/harbour.png",
          "images/locations/loc-1/map.png",
        ],
      },
      {
        id: "loc-2",
        playset_id: "playset-1",
        name: "Old Lighthouse",
        parent_location_id: "loc-1",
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
        created_at: T,
        updated_at: T,
        gmDetails: null,
        publicNote: null,
        gmOnlyNote: null,
        images: [],
      },
    ],
    npcs: [
      {
        id: "npc-1",
        playset_id: "playset-1",
        name: "Miri",
        image_filenames: ["portrait.png"],
        icon: null,
        shared_with_players: false,
        pronouns: "she/her",
        species: null,
        last_location_id: "loc-2",
        character_connections: {},
        character_bonds: {},
        character_bond_progress: {},
        rank: "Keeper",
        callsign: null,
        voice: "Low and unhurried",
        created_at: T,
        updated_at: T,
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
        publicNote: null,
        gmOnlyNote: { contentBase64: null },
        images: ["images/npcs/npc-1/portrait.png"],
      },
    ],
    lore: [
      {
        id: "lore-1",
        playset_id: "playset-1",
        name: "The Sunken Vault",
        image_filenames: [],
        icon: null,
        shared_with_players: true,
        tags: ["harbour"],
        created_at: T,
        updated_at: T,
        publicNote: { contentBase64: "CQ==" },
        gmOnlyNote: null,
        images: [],
      },
    ],
    randomTables: [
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
    ],
    plotSteps: [
      {
        id: "step-1",
        playset_id: "playset-1",
        title: "The tide floods",
        summary: "Water rises",
        details: "Miri knows a way up.",
        sort_order: 0,
        done: true,
        created_at: T,
        updated_at: T,
      },
    ],
  };
}

async function zipBytes(
  document: Record<string, unknown> | null,
  files: Record<string, Uint8Array> = {}
): Promise<ArrayBuffer> {
  const zip = new JSZip();
  if (document !== null) {
    zip.file("playset.json", JSON.stringify(document));
  }
  zip.file("manifest.json", "{}");
  zip.file(
    "images/locations/loc-1/harbour.png",
    new Uint8Array([10, 20, 30])
  );
  zip.file("images/locations/loc-1/map.png", new Uint8Array([40, 50]));
  zip.file("images/npcs/npc-1/portrait.png", new Uint8Array([60]));
  for (const [path, bytes] of Object.entries(files)) {
    zip.file(path, bytes);
  }
  return zip.generateAsync({ type: "arraybuffer" });
}

// Seam under test: the playset importer (#386), run against the
// playset API calls and the note module with the zip built in memory.
// It must refuse a broken file before writing anything, remap every
// id and link into the new playset the importer creates, and delete
// what it created when a step fails partway.
describe("importPlaysetZip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedMocks();
  });

  it("rejects an unknown schema version before creating anything", async () => {
    const doc = exportDocument();
    doc.schemaVersion = 99;
    await expect(
      importPlaysetZip({ zip: await zipBytes(doc) })
    ).rejects.toThrow("Unsupported adventure schema version: 99");
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects a zip missing playset.json before creating anything", async () => {
    await expect(
      importPlaysetZip({ zip: await zipBytes(null) })
    ).rejects.toThrow("no playset.json");
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects a file that is not a zip before creating anything", async () => {
    await expect(
      importPlaysetZip({ zip: new TextEncoder().encode("not a zip") })
    ).rejects.toThrow("could not be read");
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects a zip over the size limit naming that limit before creating anything", async () => {
    // The refusal must name the limit constant's own value (#985):
    // a size one byte over the cap refuses, and the message carries
    // the label built from that cap, so the two cannot drift apart.
    expect(MAX_PLAYSET_ZIP_SIZE_LABEL).toBe(
      `${MAX_PLAYSET_ZIP_SIZE / (1024 * 1024)} MB`
    );
    // A stand-in input whose reported size is over the cap: the size
    // check runs before the zip is read, so no real file at the cap
    // is needed to exercise it.
    const huge = new Uint8Array(0);
    Object.defineProperty(huge, "byteLength", {
      value: MAX_PLAYSET_ZIP_SIZE + 1,
    });
    await expect(importPlaysetZip({ zip: huge })).rejects.toThrow(
      `over the ${MAX_PLAYSET_ZIP_SIZE_LABEL} limit`
    );
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects a Blob over the size limit by its size before creating anything", async () => {
    // The browser passes a File (a Blob) from the file picker, so the
    // Blob.size branch is the one real uploads take (#682).
    const huge = new Blob([new Uint8Array(0)]);
    Object.defineProperty(huge, "size", {
      value: MAX_PLAYSET_ZIP_SIZE + 1,
    });
    await expect(importPlaysetZip({ zip: huge })).rejects.toThrow(
      `over the ${MAX_PLAYSET_ZIP_SIZE_LABEL} limit`
    );
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects an image entry over the 10 MB limit before creating anything", async () => {
    const doc = exportDocument();
    const locations = doc.locations as Array<Record<string, unknown>>;
    // The child location lists one image whose uncompressed size in
    // the zip directory is over the per-image cap.
    locations[1].image_filenames = ["big.png"];
    locations[1].images = ["images/locations/loc-2/big.png"];
    const big = new Uint8Array(MAX_FILE_SIZE + 1);
    await expect(
      importPlaysetZip({
        zip: await zipBytes(doc, {
          "images/locations/loc-2/big.png": big,
        }),
      })
    ).rejects.toThrow(`over the ${MAX_FILE_SIZE_LABEL} limit: big.png`);
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects a row naming an image the zip does not bundle", async () => {
    const doc = exportDocument();
    const locations = doc.locations as Array<Record<string, unknown>>;
    locations[0].image_filenames = ["harbour.png", "ghost.png"];
    await expect(
      importPlaysetZip({ zip: await zipBytes(doc) })
    ).rejects.toThrow("ghost.png");
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects a listed image path that is not in the zip", async () => {
    const doc = exportDocument();
    const locations = doc.locations as Array<Record<string, unknown>>;
    locations[0].images = ["images/locations/loc-1/ghost.png"];
    await expect(
      importPlaysetZip({ zip: await zipBytes(doc) })
    ).rejects.toThrow("images/locations/loc-1/ghost.png");
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects an item listing another item's image file", async () => {
    const doc = exportDocument();
    const locations = doc.locations as Array<Record<string, unknown>>;
    // The child location names no images of its own, but lists the
    // parent's harbour file: the exporter scopes each item's files
    // under its own folder, so this file borrows another item's
    // bytes and must refuse before anything is created.
    locations[1].images = ["images/locations/loc-1/harbour.png"];
    await expect(
      importPlaysetZip({ zip: await zipBytes(doc) })
    ).rejects.toThrow("images/locations/loc-1/harbour.png");
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("rejects an item with a blank name before creating anything", async () => {
    const doc = exportDocument();
    const locations = doc.locations as Array<Record<string, unknown>>;
    locations[0].name = "  ";
    await expect(
      importPlaysetZip({ zip: await zipBytes(doc) })
    ).rejects.toThrow("location that could not be read");
    expect(mocks.createPlayset).not.toHaveBeenCalled();
  });

  it("creates a new playset for the importer with ids and links remapped", async () => {
    const result = await importPlaysetZip({
      zip: await zipBytes(exportDocument()),
    });

    expect(result).toMatchObject({ id: "new-playset", creator: "importer-1" });
    expect(mocks.createPlayset).toHaveBeenCalledWith({
      name: "Harbour Playset",
    });
    expect(mocks.updatePlayset).toHaveBeenCalledWith({
      playsetId: "new-playset",
      description: "A starter harbour.",
      introduction: "Welcome aboard.",
      contentFilter: { lines: ["assets:storm"] },
    });

    // Locations: the child copy's parent names the parent copy, and
    // the hex map cell's location ids name the copies (the ghost id,
    // naming no location of the export, drops out).
    expect(mocks.updatePlaysetLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        locationId: "new-loc-2",
        parentLocationId: "new-loc-1",
      })
    );
    expect(mocks.updatePlaysetLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        locationId: "new-loc-1",
        map: {
          "0": {
            "0": {
              type: "path",
              locationIds: ["new-loc-1", "new-loc-2"],
            },
          },
        },
      })
    );

    // The NPC's last location names its copy, and every copy keeps
    // its file's sharing value under the new hidden default (#725):
    // the locations and lore were shared in the file, the NPC was not.
    expect(mocks.createPlaysetNPC).toHaveBeenCalledWith(
      expect.objectContaining({
        playsetId: "new-playset",
        name: "Miri",
        lastLocationId: "new-loc-2",
        sharedWithPlayers: false,
      })
    );
    expect(mocks.createPlaysetLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        playsetId: "new-playset",
        name: "Harbour Town",
        sharedWithPlayers: true,
      })
    );
    expect(mocks.createPlaysetLore).toHaveBeenCalledWith(
      expect.objectContaining({
        playsetId: "new-playset",
        name: "The Sunken Vault",
        sharedWithPlayers: true,
      })
    );

    // GM details ride along under the new ids.
    expect(mocks.setPlaysetLocationGMDetails).toHaveBeenCalledWith(
      expect.objectContaining({
        locationId: "new-loc-1",
        descriptor: "A busy harbour",
        trouble: "The tide floods",
      })
    );
    expect(mocks.setPlaysetNPCGMDetails).toHaveBeenCalledWith(
      expect.objectContaining({ npcId: "new-npc-1", role: "Harbour master" })
    );

    // Note contents land as the same bytes under the new notes.
    expect(mocks.writeSavedBytes).toHaveBeenCalledWith(
      { kind: "playset", id: "loc-public-note" },
      new Uint8Array([1, 2, 3])
    );
    expect(mocks.writeSavedBytes).toHaveBeenCalledWith(
      { kind: "playset", id: "loc-gm-note" },
      new Uint8Array([4, 5])
    );
    expect(mocks.writeSavedBytes).toHaveBeenCalledWith(
      { kind: "playset", id: "lore-public-note" },
      new Uint8Array([9])
    );
    // A note row with nothing saved yet writes no content.
    expect(mocks.writeSavedBytes).not.toHaveBeenCalledWith(
      { kind: "playset", id: "npc-gm-note" },
      expect.anything()
    );

    // Images upload under the copies, same filenames and bytes.
    expect(mocks.uploadPlaysetImageBytes).toHaveBeenCalledWith(
      "new-playset",
      "new-loc-1",
      "harbour.png",
      new Uint8Array([10, 20, 30])
    );
    expect(mocks.uploadPlaysetImageBytes).toHaveBeenCalledWith(
      "new-playset",
      "new-npc-1",
      "portrait.png",
      new Uint8Array([60])
    );

    expect(mocks.createPlaysetRandomTable).toHaveBeenCalledWith({
      playsetId: "new-playset",
      name: "Weather",
      sharedWithPlayers: false,
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
    expect(mocks.createPlaysetPlotStep).toHaveBeenCalledWith({
      playsetId: "new-playset",
      title: "The tide floods",
      summary: "Water rises",
      details: "Miri knows a way up.",
      sortOrder: 0,
      done: true,
    });
    expect(mocks.deletePlayset).not.toHaveBeenCalled();
  });

  it("deletes the new playset when a step fails partway", async () => {
    mocks.createPlaysetNPC.mockRejectedValue(new Error("insert failed"));

    await expect(
      importPlaysetZip({ zip: await zipBytes(exportDocument()) })
    ).rejects.toThrow("Failed to import this adventure.");
    expect(mocks.deletePlayset).toHaveBeenCalledWith({
      playsetId: "new-playset",
    });
  });
});
