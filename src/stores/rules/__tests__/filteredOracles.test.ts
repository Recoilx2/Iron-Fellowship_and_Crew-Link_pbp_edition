import { describe, expect, it } from "vitest";
import { Datasworn } from "@datasworn-community/core";

import { selectFilteredOracleMaps } from "../helpers/filteredOracles";
import { parseOraclesIntoMaps } from "../helpers/parseOraclesIntoMaps";

// Seam under test: the rules store's filtered oracle selector (#392). A
// campaign's content filter hides oracle tables from the oracles list
// on top of the hidden-oracle list, and a table whose rows are all
// hidden is hidden too; the unfiltered maps behind id lookups still
// return them. Fixtures are invented; ids and tag namespaces follow
// docs/research/playset-tags.md.

const shownRow = {
  _id: "oracle_rollable.row:invented/tables/persona.1",
  roll: { min: 1, max: 50 },
  text: "Brigand",
};

const supernaturalPersonaRow = {
  _id: "oracle_rollable.row:invented/tables/persona.11",
  roll: { min: 51, max: 100 },
  text: "Cultist",
  tags: { sundered_isles: { supernatural: true } },
};

const personaTable = {
  _id: "oracle_rollable:invented/tables/persona",
  name: "Your Persona",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d100",
  rows: [shownRow, supernaturalPersonaRow],
} as unknown as Datasworn.OracleRollable;

const supernaturalTable = {
  _id: "oracle_rollable:invented/tables/omens",
  name: "Omens",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d6",
  tags: { _core: { supernatural: true } },
  rows: [
    {
      _id: "oracle_rollable.row:invented/tables/omens.1",
      roll: { min: 1, max: 6 },
      text: "A chill wind",
    },
  ],
} as unknown as Datasworn.OracleRollable;

const allHiddenRowsTable = {
  _id: "oracle_rollable:invented/tables/spirits",
  name: "Spirits",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d6",
  rows: [
    {
      _id: "oracle_rollable.row:invented/tables/spirits.1",
      roll: { min: 1, max: 3 },
      text: "Wisp",
      tags: { sundered_isles: { supernatural: true } },
    },
    {
      _id: "oracle_rollable.row:invented/tables/spirits.2",
      roll: { min: 4, max: 6 },
      text: "Shade",
      tags: { sundered_isles: { supernatural: true } },
    },
  ],
} as unknown as Datasworn.OracleRollable;

const plainTable = {
  _id: "oracle_rollable:invented/tables/weather",
  name: "Weather",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d6",
  rows: [
    {
      _id: "oracle_rollable.row:invented/tables/weather.1",
      roll: { min: 1, max: 6 },
      text: "Calm",
    },
  ],
} as unknown as Datasworn.OracleRollable;

// A table whose only shown rows carry no roll range: listed but
// unrollable, so the filter hides it like an all-hidden-rows table (#681).
// Its rolled rows are hidden by the filter; its shown rows have no roll
// range, so the table can never give a result.
const noRollRangeTable = {
  _id: "oracle_rollable:invented/tables/desert/settlements",
  name: "Desert Settlements",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d100",
  rows: [
    {
      _id: "oracle_rollable.row:invented/tables/desert/settlements.1",
      roll: { min: 1, max: 33 },
      text: "Expanse",
      tags: { sundered_isles: { supernatural: true } },
    },
    {
      _id: "oracle_rollable.row:invented/tables/desert/settlements.2",
      roll: { min: 34, max: 66 },
      text: "Outpost",
      tags: { sundered_isles: { supernatural: true } },
    },
    {
      _id: "oracle_rollable.row:invented/tables/desert/settlements.3",
      roll: { min: 67, max: 100 },
      text: "Ruins",
      tags: { sundered_isles: { supernatural: true } },
    },
    {
      _id: "oracle_rollable.row:invented/tables/desert/settlements.4",
      text: "Buried city",
    },
    {
      _id: "oracle_rollable.row:invented/tables/desert/settlements.5",
      text: "Oasis",
    },
  ],
} as unknown as Datasworn.OracleRollable;

const tablesCollection = {
  _id: "oracle_collection:invented/tables",
  name: "Invented Oracles",
  type: "oracle_collection",
  oracle_type: "tables",
  contents: {
    [supernaturalTable._id]: supernaturalTable,
    [personaTable._id]: personaTable,
    [allHiddenRowsTable._id]: allHiddenRowsTable,
    [plainTable._id]: plainTable,
    [noRollRangeTable._id]: noRollRangeTable,
  },
  collections: {},
} as unknown as Datasworn.OracleTablesCollection;

// The maps the store actually holds, built the way the store builds
// them, so the id lookup below is the production rollable map — not a
// fixture copy.
const oracleMaps = parseOraclesIntoMaps({
  [tablesCollection._id]: tablesCollection,
});

function listedTableIds(
  map: Record<string, Datasworn.OracleCollection>,
): string[] {
  return Object.values(map).flatMap((collection) =>
    Object.values(collection.contents ?? {}).map((table) => table._id),
  );
}

describe("filtered oracle selector (#392)", () => {
  it("hides a filtered table and keeps the rest", () => {
    const filtered = selectFilteredOracleMaps(oracleMaps, {
      lines: ["!oracle_rollable:** [_core.supernatural=true]"],
    });

    expect(listedTableIds(filtered.oracleCollectionMap)).not.toContain(
      supernaturalTable._id,
    );
    expect(listedTableIds(filtered.oracleCollectionMap)).toContain(
      plainTable._id,
    );
    expect(filtered.oracleRollableMap[supernaturalTable._id]).toBeUndefined();
    expect(filtered.oracleRollableMap[plainTable._id]).toBeDefined();
  });

  it("hides a table whose rows are all hidden, and trims hidden rows from a table that stays", () => {
    const filtered = selectFilteredOracleMaps(oracleMaps, {
      lines: ["!oracle_rollable.row:** [sundered_isles.supernatural=true]"],
    });

    expect(listedTableIds(filtered.oracleCollectionMap)).not.toContain(
      allHiddenRowsTable._id,
    );
    expect(filtered.oracleRollableMap[allHiddenRowsTable._id]).toBeUndefined();

    // One shown row remains, so the table stays — without the hidden row.
    expect(listedTableIds(filtered.oracleCollectionMap)).toContain(
      personaTable._id,
    );
    expect(filtered.oracleRollableMap[personaTable._id].rows).toEqual([
      shownRow,
    ]);
  });

  it("hides what the no-supernatural preset hides, tables and rows alike", () => {
    const filtered = selectFilteredOracleMaps(
      oracleMaps,
      { presetId: "no-supernatural" },
      "starforged",
    );

    expect(listedTableIds(filtered.oracleCollectionMap)).not.toContain(
      supernaturalTable._id,
    );
    expect(listedTableIds(filtered.oracleCollectionMap)).not.toContain(
      allHiddenRowsTable._id,
    );
    expect(listedTableIds(filtered.oracleCollectionMap)).toContain(
      personaTable._id,
    );
    expect(listedTableIds(filtered.oracleCollectionMap)).toContain(
      plainTable._id,
    );
  });

  it("ignores a preset the ruleset does not offer, but still applies the rule lines (#488, decision #396)", () => {
    // A campaign started from a playset on another ruleset carries the
    // playset's preset (here Starforged's no-supernatural) onto a
    // campaign whose ruleset (classic) never offers it. The preset
    // must not hide the supernatural table on classic, while the
    // campaign's own rule line still hides the weather table.
    const filtered = selectFilteredOracleMaps(
      oracleMaps,
      {
        presetId: "no-supernatural",
        lines: ["!oracle_rollable:invented/tables/weather"],
      },
      "classic",
    );

    expect(listedTableIds(filtered.oracleCollectionMap)).toContain(
      supernaturalTable._id,
    );
    expect(listedTableIds(filtered.oracleCollectionMap)).not.toContain(
      plainTable._id,
    );
    expect(filtered.oracleRollableMap[supernaturalTable._id]).toBeDefined();
    expect(filtered.oracleRollableMap[plainTable._id]).toBeUndefined();
  });

  it("still returns a filtered-out table by id, and leaves the source maps untouched", () => {
    const filtered = selectFilteredOracleMaps(oracleMaps, {
      lines: ["!oracle_rollable:** [_core.supernatural=true]"],
    });

    expect(listedTableIds(filtered.oracleCollectionMap)).not.toContain(
      supernaturalTable._id,
    );
    // Id lookups stay unfiltered (#392): a dialog or a past roll naming
    // the table still resolves it from the store's own maps.
    expect(oracleMaps.oracleRollableMap[supernaturalTable._id]).toBe(
      supernaturalTable,
    );
    expect(oracleMaps.oracleRollableMap[personaTable._id].rows).toHaveLength(
      2,
    );
  });

  it("hides a table whose shown rows all lack a roll range (#681)", () => {
    // The desert settlements table: its rolled rows are hidden by the
    // filter, and its only shown rows carry no roll range, so the table
    // can never give a result. It is hidden like an all-hidden-rows
    // table, and a nested collection holding only it disappears too.
    const rolledRowHidden = {
      _id: "oracle_rollable:invented/tables/desert/rolled",
      name: "Desert Rolled",
      type: "oracle_rollable",
      oracle_type: "table_text",
      dice: "1d100",
      rows: [
        {
          _id: "oracle_rollable.row:invented/tables/desert/rolled.1",
          roll: { min: 1, max: 50 },
          text: "Expanse",
          tags: { sundered_isles: { supernatural: true } },
        },
        {
          _id: "oracle_rollable.row:invented/tables/desert/rolled.2",
          roll: { min: 51, max: 100 },
          text: "Outpost",
          tags: { sundered_isles: { supernatural: true } },
        },
        {
          _id: "oracle_rollable.row:invented/tables/desert/rolled.3",
          text: "Ruins",
        },
      ],
    } as unknown as Datasworn.OracleRollable;

    const nestedCollection = {
      _id: "oracle_collection:invented/tables/desert",
      name: "Desert",
      type: "oracle_collection",
      oracle_type: "tables",
      contents: {
        [rolledRowHidden._id]: rolledRowHidden,
        [noRollRangeTable._id]: noRollRangeTable,
      },
      collections: {},
    } as unknown as Datasworn.OracleTablesCollection;

    const rootCollection = {
      _id: "oracle_collection:invented/root",
      name: "Root",
      type: "oracle_collection",
      oracle_type: "tables",
      contents: {},
      collections: {
        [nestedCollection._id]: nestedCollection,
      },
    } as unknown as Datasworn.OracleTablesCollection;

    const maps = parseOraclesIntoMaps({
      [rootCollection._id]: rootCollection,
    });

    const filtered = selectFilteredOracleMaps(maps, {
      lines: ["!oracle_rollable.row:** [sundered_isles.supernatural=true]"],
    });

    // Both tables are hidden: the rolled one because its rolled rows
    // are all hidden, the no-roll-range one because its shown rows
    // cannot be rolled.
    expect(
      filtered.oracleRollableMap[rolledRowHidden._id],
    ).toBeUndefined();
    expect(
      filtered.oracleRollableMap[noRollRangeTable._id],
    ).toBeUndefined();

    // The nested collection that held only hidden tables is gone too.
    const filteredRoot = filtered.oracleCollectionMap[rootCollection._id];
    expect(
      (filteredRoot as Datasworn.OracleTablesCollection).collections,
    ).toEqual({});
  });

  it("changes nothing for an empty or missing filter", () => {
    expect(selectFilteredOracleMaps(oracleMaps, undefined)).toBe(oracleMaps);
    expect(selectFilteredOracleMaps(oracleMaps, {})).toBe(oracleMaps);
    expect(selectFilteredOracleMaps(oracleMaps, { lines: [] })).toBe(
      oracleMaps,
    );
  });

  it("changes nothing for a filter whose lines all malform", () => {
    // Both selectors parse through the one parseCampaignFilter: lines
    // that parse to no rules resolve to no filter, so the input maps are
    // returned as-is, exactly as the asset selector does.
    expect(
      selectFilteredOracleMaps(oracleMaps, { lines: ["not a rule"] }),
    ).toBe(oracleMaps);
  });
});
