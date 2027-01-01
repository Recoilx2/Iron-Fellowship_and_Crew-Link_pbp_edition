import { describe, expect, it } from "vitest";

import {
  readPlaysetLocationGMDetailsRow,
  readPlaysetLocationRow,
  readPlaysetNPCRow,
  readPlaysetRow,
} from "api-calls/playsets/_getRef";

// Seam under test: the playset row readers' public results (#686). A
// row whose saved values have the wrong type does not read as the row
// its type promises, so the import refuses it, names it and creates
// nothing; the readers are where that promise is kept.

const T = "2026-12-20T00:00:00.000Z";

function locationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "loc-1",
    playset_id: "playset-1",
    name: "Harbour Town",
    parent_location_id: null,
    image_filenames: [],
    icon: null,
    shared_with_players: true,
    character_bonds: { "char-1": true, "char-2": false },
    type: "settlement",
    fields: { danger: "low" },
    map: { "0": { "0": { type: "path", locationIds: ["loc-1"] } } },
    map_rows: 1,
    map_cols: 1,
    map_hex_size: 20,
    map_background_image_filename: null,
    map_background_image_fit: null,
    map_stroke_color: null,
    show_map: true,
    picture_ids: ["picture-harbour"],
    map_background_picture_id: null,
    created_at: T,
    updated_at: T,
    ...overrides,
  };
}

function npcRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "npc-1",
    playset_id: "playset-1",
    name: "Miri",
    image_filenames: [],
    icon: null,
    shared_with_players: false,
    pronouns: "she/her",
    species: null,
    last_location_id: null,
    character_connections: { "char-1": true },
    character_bonds: { "char-2": false },
    character_bond_progress: { "char-2": 2 },
    rank: "Keeper",
    callsign: null,
    voice: "Low and unhurried",
    picture_ids: [],
    created_at: T,
    updated_at: T,
    ...overrides,
  };
}

function locationGMDetailsRow(overrides: Record<string, unknown> = {}) {
  return {
    location_id: "loc-1",
    fields: { trouble: "Storm" },
    descriptor: "A busy harbour",
    trouble: "The tide floods",
    location_features: "Old lighthouse",
    updated_at: T,
    ...overrides,
  };
}

function playsetRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "playset-1",
    name: "The Drowned Coast",
    creator: "user-1",
    description: "A starter adventure.",
    introduction: "Welcome aboard.",
    content_filter: {},
    suggested_ruleset_id: null,
    use_setting_truths: false,
    shared: false,
    archived_at: null,
    created_at: T,
    updated_at: T,
    ...overrides,
  };
}

describe("readPlaysetRow", () => {
  it("reads a set suggested ruleset", () => {
    expect(
      readPlaysetRow(playsetRow({ suggested_ruleset_id: "starforged" }))
    ).toMatchObject({ id: "playset-1", suggested_ruleset_id: "starforged" });
  });

  it("reads no suggested ruleset as null", () => {
    expect(readPlaysetRow(playsetRow())).toMatchObject({
      suggested_ruleset_id: null,
    });
    expect(
      readPlaysetRow(playsetRow({ suggested_ruleset_id: null }))
    ).toMatchObject({ suggested_ruleset_id: null });
    // A row read without the column (an older select) also reads as
    // no suggestion, like content_filter.
    const withoutColumn = playsetRow();
    delete (withoutColumn as Record<string, unknown>).suggested_ruleset_id;
    expect(readPlaysetRow(withoutColumn)).toMatchObject({
      suggested_ruleset_id: null,
    });
  });

  it("reads the uses-setting-truths switch, off unless the row says on (#812)", () => {
    expect(
      readPlaysetRow(playsetRow({ use_setting_truths: true }))
    ).toMatchObject({ use_setting_truths: true });
    expect(readPlaysetRow(playsetRow())).toMatchObject({
      use_setting_truths: false,
    });
    // A read without the column (an older select) reads as off,
    // like suggested_ruleset_id above.
    const withoutColumn = playsetRow();
    delete (withoutColumn as Record<string, unknown>).use_setting_truths;
    expect(readPlaysetRow(withoutColumn)).toMatchObject({
      use_setting_truths: false,
    });
  });

  it("refuses a uses-setting-truths switch that is not true or false", () => {
    expect(
      readPlaysetRow(playsetRow({ use_setting_truths: "yes" }))
    ).toBeUndefined();
    expect(
      readPlaysetRow(playsetRow({ use_setting_truths: 1 }))
    ).toBeUndefined();
  });

  it("reads the sharing switch, private unless the row says shared (#828)", () => {
    expect(readPlaysetRow(playsetRow({ shared: true }))).toMatchObject({
      shared: true,
    });
    expect(readPlaysetRow(playsetRow())).toMatchObject({ shared: false });
    // A read without the column (an older select) reads as private,
    // the default every new adventure starts with, like the switch
    // above.
    const withoutColumn = playsetRow();
    delete (withoutColumn as Record<string, unknown>).shared;
    expect(readPlaysetRow(withoutColumn)).toMatchObject({ shared: false });
  });

  it("refuses a sharing switch that is not true or false", () => {
    expect(readPlaysetRow(playsetRow({ shared: "yes" }))).toBeUndefined();
    expect(readPlaysetRow(playsetRow({ shared: 1 }))).toBeUndefined();
  });

  it("reads the archived time, null when the adventure is not archived (#830)", () => {
    expect(
      readPlaysetRow(playsetRow({ archived_at: "2027-03-01T00:00:00.000Z" }))
    ).toMatchObject({ archived_at: "2027-03-01T00:00:00.000Z" });
    expect(readPlaysetRow(playsetRow())).toMatchObject({ archived_at: null });
    // A read without the column (an older select) reads as not
    // archived, like the sharing switch above.
    const withoutColumn = playsetRow();
    delete (withoutColumn as Record<string, unknown>).archived_at;
    expect(readPlaysetRow(withoutColumn)).toMatchObject({ archived_at: null });
  });

  it("refuses an archived time that is not text or null", () => {
    expect(readPlaysetRow(playsetRow({ archived_at: 5 }))).toBeUndefined();
    expect(
      readPlaysetRow(playsetRow({ archived_at: true }))
    ).toBeUndefined();
  });

  it("refuses a suggested ruleset that is not text or null", () => {
    expect(
      readPlaysetRow(playsetRow({ suggested_ruleset_id: 5 }))
    ).toBeUndefined();
    expect(
      readPlaysetRow(playsetRow({ suggested_ruleset_id: ["starforged"] }))
    ).toBeUndefined();
  });
});

describe("readPlaysetLocationRow", () => {
  it("reads a well-formed location row with its bonds, fields, map and library pictures", () => {
    expect(readPlaysetLocationRow(locationRow())).toMatchObject({
      id: "loc-1",
      character_bonds: { "char-1": true, "char-2": false },
      fields: { danger: "low" },
      map: { "0": { "0": { type: "path", locationIds: ["loc-1"] } } },
      picture_ids: ["picture-harbour"],
      map_background_picture_id: null,
    });
  });

  it("reads the library pictures a place carries and the one it draws under its hex map", () => {
    expect(
      readPlaysetLocationRow(
        locationRow({
          picture_ids: ["picture-harbour", "picture-abbey"],
          map_background_picture_id: "picture-abbey-map",
        })
      )
    ).toMatchObject({
      picture_ids: ["picture-harbour", "picture-abbey"],
      map_background_picture_id: "picture-abbey-map",
    });
  });

  it("reads a row without the picture columns as no pictures, the way older selects and exports read", () => {
    const withoutPictures: Record<string, unknown> = locationRow();
    delete withoutPictures.picture_ids;
    delete withoutPictures.map_background_picture_id;
    expect(readPlaysetLocationRow(withoutPictures)).toMatchObject({
      picture_ids: [],
      map_background_picture_id: null,
    });
  });

  it("refuses a picture list that is not text and a map background that is not an id", () => {
    expect(
      readPlaysetLocationRow(locationRow({ picture_ids: "picture-harbour" }))
    ).toBeUndefined();
    expect(
      readPlaysetLocationRow(locationRow({ picture_ids: [5] }))
    ).toBeUndefined();
    expect(
      readPlaysetLocationRow(locationRow({ map_background_picture_id: 5 }))
    ).toBeUndefined();
  });

  it("reads null fields and a null map", () => {
    expect(
      readPlaysetLocationRow(locationRow({ fields: null, map: null }))
    ).toMatchObject({ fields: null, map: null });
  });

  it("refuses character bonds that are not true or false", () => {
    expect(
      readPlaysetLocationRow(
        locationRow({ character_bonds: { "char-1": 5 } })
      )
    ).toBeUndefined();
    expect(
      readPlaysetLocationRow(
        locationRow({ character_bonds: { "char-1": "yes" } })
      )
    ).toBeUndefined();
  });

  it("refuses fields that are not text", () => {
    expect(
      readPlaysetLocationRow(locationRow({ fields: { Notes: 5 } }))
    ).toBeUndefined();
  });

  it("refuses a map whose cells are not objects", () => {
    expect(
      readPlaysetLocationRow(locationRow({ map: { "0": 5 } }))
    ).toBeUndefined();
    expect(
      readPlaysetLocationRow(locationRow({ map: { "0": "north" } }))
    ).toBeUndefined();
  });
});

describe("readPlaysetLocationGMDetailsRow", () => {
  it("reads a well-formed GM details row", () => {
    expect(readPlaysetLocationGMDetailsRow(locationGMDetailsRow())).toMatchObject(
      { location_id: "loc-1", fields: { trouble: "Storm" } }
    );
  });

  it("refuses fields that are not text", () => {
    expect(
      readPlaysetLocationGMDetailsRow(
        locationGMDetailsRow({ fields: { trouble: 5 } })
      )
    ).toBeUndefined();
  });
});

describe("readPlaysetNPCRow", () => {
  it("reads a well-formed NPC row with its connections, bonds and library pictures", () => {
    expect(readPlaysetNPCRow(npcRow())).toMatchObject({
      id: "npc-1",
      character_connections: { "char-1": true },
      character_bonds: { "char-2": false },
      picture_ids: [],
    });
  });

  it("reads the library pictures an NPC carries in order, and refuses a list that is not text", () => {
    expect(
      readPlaysetNPCRow(npcRow({ picture_ids: ["picture-miri", "picture-ash"] }))
    ).toMatchObject({ picture_ids: ["picture-miri", "picture-ash"] });
    expect(readPlaysetNPCRow(npcRow({ picture_ids: [5] }))).toBeUndefined();
    const withoutPictures: Record<string, unknown> = npcRow();
    delete withoutPictures.picture_ids;
    expect(readPlaysetNPCRow(withoutPictures)).toMatchObject({ picture_ids: [] });
  });

  it("refuses character connections that are not true or false", () => {
    expect(
      readPlaysetNPCRow(npcRow({ character_connections: { "char-1": 5 } }))
    ).toBeUndefined();
  });

  it("refuses character bonds that are not true or false", () => {
    expect(
      readPlaysetNPCRow(npcRow({ character_bonds: { "char-2": "yes" } }))
    ).toBeUndefined();
  });
});
