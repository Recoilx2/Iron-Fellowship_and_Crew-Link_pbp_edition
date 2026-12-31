/**
 * Unit tests for applying ruleset changes (#310, #311).
 *
 * Seam: `applyChange` / `invertChange` over an invented Datasworn-shaped
 * fixture — pure functions in, new content and settings plus before/after
 * (or a refusal) out. What this catches: add/edit/remove for moves, oracle
 * tables and assets (including a nested move category); add/edit/remove for
 * a stat and a condition meter in the rules section; changing a registered
 * setting (and refusing an unknown name or a wrongly typed value);
 * refusals naming the missing parent or object, the caller validator's
 * first problem passed through verbatim, the inputs never mutated, and
 * inverse changes undoing each operation. What it misses: a real Datasworn
 * schema check (the browser's Ajv validator is the caller's to pass; here a
 * stub stands in for it).
 */
import { describe, expect, it } from "vitest";

import {
  applyChange,
  invertChange,
  recordedChange,
  undoChange,
  type RulesetChange,
  type RulesetContent,
  type RulesetSettings,
} from "./rulesetChanges";

const alwaysValid = () => "";

/**
 * The #310 content-kind tests, unchanged in substance: they apply to
 * content alone, so they pass empty settings beside it (#311).
 */
function applyTo(
  content: RulesetContent,
  change: RulesetChange,
  validate: (content: RulesetContent) => string,
) {
  return applyChange({ content, settings: {} }, change, validate);
}

function fixture(): RulesetContent {
  return {
    _id: "invented",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title: "Invented Ruleset",
    rules: {
      stats: {
        edge: {
          label: "Edge",
          description: "Quickness, agility, and prowess at a distance.",
        },
      },
      condition_meters: {
        health: {
          label: "Health",
          description: "How much punishment you can take.",
          shared: false,
          value: 0,
          min: 0,
          max: 5,
          rollable: true,
        },
      },
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    moves: {
      combat: {
        _id: "move_category:invented/combat",
        type: "move_category",
        name: "Combat",
        contents: {
          strike: {
            _id: "move:invented/combat/strike",
            type: "move",
            name: "Strike",
            text: "Hit it.",
          },
        },
        collections: {
          advanced: {
            _id: "move_category:invented/combat/advanced",
            type: "move_category",
            name: "Advanced",
            contents: {
              feint: {
                _id: "move:invented/combat/advanced/feint",
                type: "move",
                name: "Feint",
                text: "Trick it.",
              },
            },
            collections: {},
          },
        },
      },
    },
    oracles: {
      action: {
        _id: "oracle_collection:invented/action",
        type: "oracle_collection",
        oracle_type: "tables",
        name: "Action",
        contents: {
          explore: {
            _id: "oracle_rollable:invented/action/explore",
            type: "oracle_rollable",
            oracle_type: "table_text",
            name: "Explore an action",
            dice: "1d6",
            rows: [
              {
                _id: "oracle_rollable:invented/action/explore.0",
                roll: { min: 1, max: 6 },
                text: "Search",
              },
            ],
          },
        },
        collections: {},
      },
    },
    assets: {
      companions: {
        _id: "asset_collection:invented/companions",
        type: "asset_collection",
        name: "Companions",
        contents: {
          cat: {
            _id: "asset:invented/companions/cat",
            type: "asset",
            name: "Cat",
          },
        },
        collections: {},
      },
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function contentsAt(
  content: RulesetContent,
  section: string,
  parentKey: string,
): Record<string, Record<string, unknown>> {
  return asRecord(asRecord(asRecord(content[section])[parentKey]).contents) as Record<
    string,
    Record<string, unknown>
  >;
}

function applied(result: ReturnType<typeof applyChange>) {
  if ("refused" in result) throw new Error(result.refused);
  return result;
}

function refused(result: ReturnType<typeof applyChange>): string {
  if (!("refused" in result)) throw new Error("expected a refusal");
  return result.refused;
}

const newMove = {
  _id: "move:invented/combat/advanced/sneak",
  type: "move",
  name: "Sneak",
  text: "Avoid it.",
};

const newOracle = {
  _id: "oracle_rollable:invented/action/escape",
  type: "oracle_rollable",
  oracle_type: "table_text",
  name: "Escape an action",
  dice: "1d6",
  rows: [
    {
      _id: "oracle_rollable:invented/action/escape.0",
      roll: { min: 1, max: 6 },
      text: "Slip away",
    },
  ],
};

const newAsset = {
  _id: "asset:invented/companions/dog",
  type: "asset",
  name: "Dog",
};

describe("applyChange — moves", () => {
  it("adds a move to a nested move category, with an empty before", () => {
    const content = fixture();
    const result = applied(
      applyTo(
        content,
        {
          kind: "move",
          operation: "add",
          targetId: newMove._id,
          parentId: "move_category:invented/combat/advanced",
          object: newMove,
        },
        alwaysValid,
      ),
    );

    const advanced = asRecord(
      asRecord(asRecord(asRecord(result.content.moves).combat).collections)
        .advanced,
    );
    expect(asRecord(advanced.contents).sneak).toEqual(newMove);
    expect(result.before).toBeNull();
    expect(result.after).toEqual(newMove);
    // The existing move in the outer category is untouched.
    expect(contentsAt(result.content, "moves", "combat").strike).toEqual({
      _id: "move:invented/combat/strike",
      type: "move",
      name: "Strike",
      text: "Hit it.",
    });
  });

  it("edits a move, reporting both versions", () => {
    const edited = {
      _id: "move:invented/combat/strike",
      type: "move",
      name: "Strike Hard",
      text: "Hit it harder.",
    };
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "move",
          operation: "edit",
          targetId: edited._id,
          parentId: "move_category:invented/combat",
          object: edited,
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "moves", "combat").strike).toEqual(
      edited,
    );
    expect(result.before).toEqual({
      _id: "move:invented/combat/strike",
      type: "move",
      name: "Strike",
      text: "Hit it.",
    });
    expect(result.after).toEqual(edited);
  });

  it("removes a move, with an empty after", () => {
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "move",
          operation: "remove",
          targetId: "move:invented/combat/strike",
          parentId: "move_category:invented/combat",
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "moves", "combat")).toEqual({});
    expect(result.before).toEqual({
      _id: "move:invented/combat/strike",
      type: "move",
      name: "Strike",
      text: "Hit it.",
    });
    expect(result.after).toBeNull();
  });
});

describe("applyChange — oracle tables", () => {
  it("adds an oracle table to an oracle collection, with an empty before", () => {
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "oracle-table",
          operation: "add",
          targetId: newOracle._id,
          parentId: "oracle_collection:invented/action",
          object: newOracle,
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "oracles", "action").escape).toEqual(
      newOracle,
    );
    expect(result.before).toBeNull();
    expect(result.after).toEqual(newOracle);
  });

  it("edits an oracle table, reporting both versions", () => {
    const edited = {
      _id: "oracle_rollable:invented/action/explore",
      type: "oracle_rollable",
      oracle_type: "table_text",
      name: "Explore a place",
      dice: "1d6",
      rows: [
        {
          _id: "oracle_rollable:invented/action/explore.0",
          roll: { min: 1, max: 6 },
          text: "Search",
        },
      ],
    };
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "oracle-table",
          operation: "edit",
          targetId: edited._id,
          parentId: "oracle_collection:invented/action",
          object: edited,
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "oracles", "action").explore).toEqual(
      edited,
    );
    expect(asRecord(result.before).name).toBe("Explore an action");
    expect(result.after).toEqual(edited);
  });

  it("removes an oracle table, with an empty after", () => {
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "oracle-table",
          operation: "remove",
          targetId: "oracle_rollable:invented/action/explore",
          parentId: "oracle_collection:invented/action",
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "oracles", "action")).toEqual({});
    expect(asRecord(result.before).name).toBe("Explore an action");
    expect(result.after).toBeNull();
  });
});

describe("applyChange — assets", () => {
  it("adds an asset to an asset collection, with an empty before", () => {
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "asset",
          operation: "add",
          targetId: newAsset._id,
          parentId: "asset_collection:invented/companions",
          object: newAsset,
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "assets", "companions").dog).toEqual(
      newAsset,
    );
    expect(result.before).toBeNull();
    expect(result.after).toEqual(newAsset);
  });

  it("edits an asset, reporting both versions", () => {
    const edited = {
      _id: "asset:invented/companions/cat",
      type: "asset",
      name: "Cat (old)",
    };
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "asset",
          operation: "edit",
          targetId: edited._id,
          parentId: "asset_collection:invented/companions",
          object: edited,
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "assets", "companions").cat).toEqual(
      edited,
    );
    expect(result.before).toEqual({
      _id: "asset:invented/companions/cat",
      type: "asset",
      name: "Cat",
    });
    expect(result.after).toEqual(edited);
  });

  it("removes an asset, with an empty after", () => {
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "asset",
          operation: "remove",
          targetId: "asset:invented/companions/cat",
          parentId: "asset_collection:invented/companions",
        },
        alwaysValid,
      ),
    );

    expect(contentsAt(result.content, "assets", "companions")).toEqual({});
    expect(result.before).toEqual({
      _id: "asset:invented/companions/cat",
      type: "asset",
      name: "Cat",
    });
    expect(result.after).toBeNull();
  });
});

const newStat = {
  label: "Grit",
  description: "Resolve when the trail turns against you.",
};

const newMeter = {
  label: "Supply",
  description: "What you carry through the wilds.",
  shared: false,
  value: 0,
  min: 0,
  max: 5,
  rollable: true,
};

function rulesAt(
  content: RulesetContent,
  section: "stats" | "condition_meters",
): Record<string, Record<string, unknown>> {
  return asRecord(asRecord(content.rules)[section]) as Record<
    string,
    Record<string, unknown>
  >;
}

describe("applyChange — stats", () => {
  it("adds a stat to the rules section, with an empty before", () => {
    const content = fixture();
    const result = applied(
      applyChange(
        { content, settings: {} },
        {
          kind: "stat",
          operation: "add",
          targetId: "grit",
          object: newStat,
        },
        alwaysValid,
      ),
    );

    expect(rulesAt(result.content, "stats").grit).toEqual(newStat);
    expect(result.before).toBeNull();
    expect(result.after).toEqual(newStat);
    expect(result.settings).toEqual({});
    expect(content).toEqual(fixture());
  });

  it("edits a stat, reporting both versions", () => {
    const edited = {
      label: "Edge (old)",
      description: "Quickness, agility, and prowess at a distance.",
    };
    const result = applied(
      applyChange(
        { content: fixture(), settings: {} },
        {
          kind: "stat",
          operation: "edit",
          targetId: "edge",
          object: edited,
        },
        alwaysValid,
      ),
    );

    expect(rulesAt(result.content, "stats").edge).toEqual(edited);
    expect(result.before).toEqual({
      label: "Edge",
      description: "Quickness, agility, and prowess at a distance.",
    });
    expect(result.after).toEqual(edited);
  });

  it("removes a stat, with an empty after", () => {
    const result = applied(
      applyChange(
        { content: fixture(), settings: {} },
        {
          kind: "stat",
          operation: "remove",
          targetId: "edge",
        },
        alwaysValid,
      ),
    );

    expect(rulesAt(result.content, "stats")).toEqual({});
    expect(asRecord(result.before).label).toBe("Edge");
    expect(result.after).toBeNull();
  });

  it("refuses to add a stat that is already there, naming it", () => {
    const message = refused(
      applyChange(
        { content: fixture(), settings: {} },
        {
          kind: "stat",
          operation: "add",
          targetId: "edge",
          object: newStat,
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("edge");
  });
});

describe("applyChange — condition meters", () => {
  it("adds a condition meter to the rules section, with an empty before", () => {
    const result = applied(
      applyChange(
        { content: fixture(), settings: {} },
        {
          kind: "meter",
          operation: "add",
          targetId: "supply",
          object: newMeter,
        },
        alwaysValid,
      ),
    );

    expect(rulesAt(result.content, "condition_meters").supply).toEqual(
      newMeter,
    );
    expect(result.before).toBeNull();
    expect(result.after).toEqual(newMeter);
  });

  it("edits a condition meter's maximum, replacing the meter", () => {
    const edited = {
      label: "Health",
      description: "How much punishment you can take.",
      shared: false,
      value: 0,
      min: 0,
      max: 6,
      rollable: true,
    };
    const result = applied(
      applyChange(
        { content: fixture(), settings: {} },
        {
          kind: "meter",
          operation: "edit",
          targetId: "health",
          object: edited,
        },
        alwaysValid,
      ),
    );

    expect(rulesAt(result.content, "condition_meters").health).toEqual(
      edited,
    );
    expect(asRecord(result.before).max).toBe(5);
    expect(result.after).toEqual(edited);
  });

  it("removes a condition meter, with an empty after", () => {
    const result = applied(
      applyChange(
        { content: fixture(), settings: {} },
        {
          kind: "meter",
          operation: "remove",
          targetId: "health",
        },
        alwaysValid,
      ),
    );

    expect(rulesAt(result.content, "condition_meters")).toEqual({});
    expect(asRecord(result.before).label).toBe("Health");
    expect(result.after).toBeNull();
  });

  it("refuses to edit a condition meter that is not there, naming it", () => {
    const message = refused(
      applyChange(
        { content: fixture(), settings: {} },
        {
          kind: "meter",
          operation: "edit",
          targetId: "supplies",
          object: newMeter,
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("supplies");
  });
});

describe("applyChange — settings", () => {
  function settingsFixture(): Record<string, unknown> {
    return { actionTotalCap: 12 };
  }

  it("changes a registered setting, reporting the before and after values", () => {
    const content = fixture();
    const settings = settingsFixture();
    const result = applied(
      applyChange(
        { content, settings },
        {
          kind: "setting",
          operation: "edit",
          targetId: "actionTotalCap",
          value: 8,
        },
        alwaysValid,
      ),
    );

    expect(result.settings).toEqual({ actionTotalCap: 8 });
    expect(result.before).toBe(12);
    expect(result.after).toBe(8);
    // A setting change touches no content and mutates no input.
    expect(result.content).toEqual(fixture());
    expect(settings).toEqual({ actionTotalCap: 12 });
  });

  it("adds a setting that is not stored yet, with an empty before", () => {
    const result = applied(
      applyChange(
        { content: fixture(), settings: settingsFixture() },
        {
          kind: "setting",
          operation: "add",
          targetId: "progressTracks",
          value: ["Oath", "Trail"],
        },
        alwaysValid,
      ),
    );

    expect(result.settings).toEqual({
      actionTotalCap: 12,
      progressTracks: ["Oath", "Trail"],
    });
    expect(result.before).toBeNull();
    expect(result.after).toEqual(["Oath", "Trail"]);
  });

  it("registers the retired assets setting (#740): an array of asset ids, recorded and undone like any setting", () => {
    const hawk = "asset:invented/companion/hawk";
    const retire: RulesetChange = {
      kind: "setting",
      operation: "add",
      targetId: "retiredAssets",
      value: [hawk],
    };
    const retired = applied(
      applyChange(
        { content: fixture(), settings: settingsFixture() },
        retire,
        alwaysValid,
      ),
    );
    expect(retired.settings).toEqual({ actionTotalCap: 12, retiredAssets: [hawk] });
    expect(retired.before).toBeNull();
    expect(retired.after).toEqual([hawk]);

    const undone = undoChange(
      { content: retired.content, settings: retired.settings },
      {
        change: recordedChange(retire, retired.beforeIndex),
        before: retired.before,
        after: retired.after,
      },
      alwaysValid,
    );
    expect(applied(undone).settings).toEqual({ actionTotalCap: 12 });

    const refused = applyChange(
      { content: fixture(), settings: settingsFixture() },
      { ...retire, value: hawk },
      alwaysValid,
    );
    expect(refused).toEqual({
      refused: "ruleset setting retiredAssets must be a value of type array",
    });
  });

  it("removes a stored setting, with an empty after", () => {
    const result = applied(
      applyChange(
        { content: fixture(), settings: settingsFixture() },
        {
          kind: "setting",
          operation: "remove",
          targetId: "actionTotalCap",
        },
        alwaysValid,
      ),
    );

    expect(result.settings).toEqual({});
    expect(result.before).toBe(12);
    expect(result.after).toBeNull();
  });

  it("refuses an unknown setting, naming it", () => {
    const message = refused(
      applyChange(
        { content: fixture(), settings: settingsFixture() },
        {
          kind: "setting",
          operation: "edit",
          targetId: "noSuchSetting",
          value: 8,
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("noSuchSetting");
  });

  it("refuses a value of the wrong type for a setting, naming the setting and its type", () => {
    const message = refused(
      applyChange(
        { content: fixture(), settings: settingsFixture() },
        {
          kind: "setting",
          operation: "edit",
          targetId: "actionTotalCap",
          value: "twelve",
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("actionTotalCap");
    expect(message).toContain("number");
  });

  it("refuses to change a setting that is not stored, naming it", () => {
    const message = refused(
      applyChange(
        { content: fixture(), settings: settingsFixture() },
        {
          kind: "setting",
          operation: "edit",
          targetId: "progressTracks",
          value: ["Oath"],
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("progressTracks");
  });
});

describe("applyChange — refusals", () => {
  it("refuses an add naming a missing move category", () => {
    const message = refused(
      applyTo(
        fixture(),
        {
          kind: "move",
          operation: "add",
          targetId: newMove._id,
          parentId: "move_category:invented/missing",
          object: newMove,
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("move_category:invented/missing");
  });

  it("refuses an edit naming a missing target object", () => {
    const message = refused(
      applyTo(
        fixture(),
        {
          kind: "asset",
          operation: "edit",
          targetId: "asset:invented/companions/ghost",
          parentId: "asset_collection:invented/companions",
          object: { _id: "asset:invented/companions/ghost", name: "Ghost" },
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("asset:invented/companions/ghost");
  });

  it("refuses a remove naming a missing target object", () => {
    const message = refused(
      applyTo(
        fixture(),
        {
          kind: "oracle-table",
          operation: "remove",
          targetId: "oracle_rollable:invented/action/ghost",
          parentId: "oracle_collection:invented/action",
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("oracle_rollable:invented/action/ghost");
  });

  it("refuses an add whose target already exists, naming it", () => {
    const message = refused(
      applyTo(
        fixture(),
        {
          kind: "move",
          operation: "add",
          targetId: "move:invented/combat/strike",
          parentId: "move_category:invented/combat",
          object: {
            _id: "move:invented/combat/strike",
            type: "move",
            name: "Strike Again",
          },
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("move:invented/combat/strike");
  });

  it("refuses with the passed validator's first problem", () => {
    const moveWithoutName = {
      _id: "move:invented/combat/sneak",
      type: "move",
      text: "Avoid it.",
    };
    const validate = (content: RulesetContent): string => {
      const contents = contentsAt(content, "moves", "combat");
      const sneak = contents.sneak as Record<string, unknown> | undefined;
      return sneak && typeof sneak.name !== "string"
        ? "moves/combat/contents/sneak must have a name"
        : "";
    };

    const message = refused(
      applyTo(
        fixture(),
        {
          kind: "move",
          operation: "add",
          targetId: moveWithoutName._id,
          parentId: "move_category:invented/combat",
          object: moveWithoutName,
        },
        validate,
      ),
    );

    expect(message).toBe("moves/combat/contents/sneak must have a name");
  });

  it("refuses an add with no object to add", () => {
    const message = refused(
      applyTo(
        fixture(),
        {
          kind: "move",
          operation: "add",
          targetId: newMove._id,
          parentId: "move_category:invented/combat/advanced",
        },
        alwaysValid,
      ),
    );

    expect(message).toContain("object");
  });
});

describe("applyChange — the input is never mutated", () => {
  it("leaves the input content unchanged after every kind of change", () => {
    const changes: RulesetChange[] = [
      {
        kind: "move",
        operation: "add",
        targetId: newMove._id,
        parentId: "move_category:invented/combat/advanced",
        object: newMove,
      },
      {
        kind: "move",
        operation: "edit",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
        object: {
          _id: "move:invented/combat/strike",
          type: "move",
          name: "Strike Hard",
        },
      },
      {
        kind: "move",
        operation: "remove",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
      },
      {
        kind: "oracle-table",
        operation: "add",
        targetId: newOracle._id,
        parentId: "oracle_collection:invented/action",
        object: newOracle,
      },
      {
        kind: "oracle-table",
        operation: "edit",
        targetId: "oracle_rollable:invented/action/explore",
        parentId: "oracle_collection:invented/action",
        object: {
          _id: "oracle_rollable:invented/action/explore",
          type: "oracle_rollable",
          oracle_type: "table_text",
          name: "Explore a place",
          dice: "1d6",
          rows: [],
        },
      },
      {
        kind: "oracle-table",
        operation: "remove",
        targetId: "oracle_rollable:invented/action/explore",
        parentId: "oracle_collection:invented/action",
      },
      {
        kind: "asset",
        operation: "add",
        targetId: newAsset._id,
        parentId: "asset_collection:invented/companions",
        object: newAsset,
      },
      {
        kind: "asset",
        operation: "edit",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
        object: {
          _id: "asset:invented/companions/cat",
          type: "asset",
          name: "Cat (old)",
        },
      },
      {
        kind: "asset",
        operation: "remove",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
      },
    ];

    for (const change of changes) {
      const content = fixture();
      const snapshot = fixture();
      const result = applied(applyTo(content, change, alwaysValid));
      expect(content).toEqual(snapshot);
      expect(result.content).not.toBe(content);
      // Mutating the returned content must not reach the input.
      asRecord(result.content.moves).combat = { _id: "tampered" };
      expect(content).toEqual(snapshot);
    }
  });

  it("shares no objects between the input, the change object, the result content and before/after", () => {
    const content = fixture();
    const snapshot = fixture();
    const changeObject = {
      _id: "move:invented/combat/strike",
      type: "move",
      name: "Strike Hard",
      text: "Hit it harder.",
    };
    const result = applied(
      applyTo(
        content,
        {
          kind: "move",
          operation: "edit",
          targetId: changeObject._id,
          parentId: "move_category:invented/combat",
          object: changeObject,
        },
        alwaysValid,
      ),
    );

    // Tamper with every object the caller could reach after the call.
    changeObject.name = "tampered change object";
    asRecord(result.before).name = "tampered before";
    asRecord(result.after).name = "tampered after";

    expect(content).toEqual(snapshot);
    expect(contentsAt(result.content, "moves", "combat").strike.name).toBe(
      "Strike Hard",
    );
    expect(asRecord(result.before).name).toBe("tampered before");
  });

  it("shares no objects between the inputs and the results of stat, meter and object-valued setting changes", () => {
    const content = fixture();
    const contentSnapshot = fixture();
    const settings = {
      momentumBurn: { enabled: true, min: -6, max: 10 },
    };
    const settingsSnapshot = {
      momentumBurn: { enabled: true, min: -6, max: 10 },
    };
    const newValue = { enabled: false, min: -4, max: 8 };
    const editedStat = { label: "Edge (old)", description: "Changed." };
    const editedMeter = { ...newMeter, max: 6 };

    const statResult = applied(
      applyChange(
        { content, settings },
        {
          kind: "stat",
          operation: "edit",
          targetId: "edge",
          object: editedStat,
        },
        alwaysValid,
      ),
    );
    const meterResult = applied(
      applyChange(
        { content, settings },
        {
          kind: "meter",
          operation: "edit",
          targetId: "health",
          object: editedMeter,
        },
        alwaysValid,
      ),
    );
    const settingResult = applied(
      applyChange(
        { content, settings },
        {
          kind: "setting",
          operation: "edit",
          targetId: "momentumBurn",
          value: newValue,
        },
        alwaysValid,
      ),
    );

    // Tampering with the change objects must not reach any result.
    editedStat.label = "tampered change object";
    editedMeter.max = 99;
    newValue.max = 99;
    expect(rulesAt(statResult.content, "stats").edge.label).toBe("Edge (old)");
    expect(asRecord(statResult.after).label).toBe("Edge (old)");
    expect(rulesAt(meterResult.content, "condition_meters").health.max).toBe(6);
    expect(asRecord(meterResult.after).max).toBe(6);
    expect(asRecord(settingResult.after).max).toBe(8);
    expect(asRecord(settingResult.settings.momentumBurn).max).toBe(8);

    // Tampering with the results must not reach the inputs.
    asRecord(rulesAt(statResult.content, "stats").edge).label = "tampered";
    asRecord(statResult.after).label = "tampered";
    asRecord(rulesAt(meterResult.content, "condition_meters").health).max = 99;
    asRecord(meterResult.before).max = 99;
    asRecord(settingResult.settings.momentumBurn).max = 99;
    asRecord(settingResult.after).max = 99;
    asRecord(settingResult.before).max = 99;

    expect(content).toEqual(contentSnapshot);
    expect(settings).toEqual(settingsSnapshot);
    // The tampering above reached only copies the caller was handed:
    // a fresh edit still sees the untouched stored number.
    const again = applied(
      applyChange(
        { content, settings },
        {
          kind: "setting",
          operation: "edit",
          targetId: "momentumBurn",
          value: { enabled: true, min: 0, max: 1 },
        },
        alwaysValid,
      ),
    );
    expect(asRecord(again.before).max).toBe(10);
  });
});

describe("invertChange", () => {
  it("inverts an add into a remove that restores the original content", () => {
    const content = fixture();
    const change: RulesetChange = {
      kind: "move",
      operation: "add",
      targetId: newMove._id,
      parentId: "move_category:invented/combat/advanced",
      object: newMove,
    };
    const added = applied(applyTo(content, change, alwaysValid));
    const inverse = invertChange(change, added.before, added.after);

    expect(inverse).toEqual({
      kind: "move",
      operation: "remove",
      targetId: newMove._id,
      parentId: "move_category:invented/combat/advanced",
    });
    const undone = applied(applyTo(added.content, inverse, alwaysValid));
    expect(undone.content).toEqual(content);
  });

  it("inverts an edit into an edit restoring the before object", () => {
    const content = fixture();
    const edited = {
      _id: "asset:invented/companions/cat",
      type: "asset",
      name: "Cat (old)",
    };
    const change: RulesetChange = {
      kind: "asset",
      operation: "edit",
      targetId: edited._id,
      parentId: "asset_collection:invented/companions",
      object: edited,
    };
    const appliedEdit = applied(applyTo(content, change, alwaysValid));
    const inverse = invertChange(change, appliedEdit.before, appliedEdit.after);

    expect(inverse.operation).toBe("edit");
    expect(inverse.object).toEqual(appliedEdit.before);
    const undone = applied(
      applyTo(appliedEdit.content, inverse, alwaysValid),
    );
    expect(undone.content).toEqual(content);
  });

  it("inverts a remove into an add of the before object", () => {
    const content = fixture();
    const change: RulesetChange = {
      kind: "oracle-table",
      operation: "remove",
      targetId: "oracle_rollable:invented/action/explore",
      parentId: "oracle_collection:invented/action",
    };
    const removed = applied(applyTo(content, change, alwaysValid));
    const inverse = invertChange(change, removed.before, removed.after);

    expect(inverse).toEqual({
      kind: "oracle-table",
      operation: "add",
      targetId: "oracle_rollable:invented/action/explore",
      parentId: "oracle_collection:invented/action",
      object: removed.before,
    });
    const undone = applied(applyTo(removed.content, inverse, alwaysValid));
    expect(undone.content).toEqual(content);
  });

  it("inverts a stat add into a remove that restores the original content", () => {
    const content = fixture();
    const change: RulesetChange = {
      kind: "stat",
      operation: "add",
      targetId: "grit",
      object: newStat,
    };
    const added = applied(
      applyChange({ content, settings: {} }, change, alwaysValid),
    );
    const inverse = invertChange(change, added.before, added.after);

    expect(inverse).toEqual({
      kind: "stat",
      operation: "remove",
      targetId: "grit",
    });
    const undone = applied(
      applyChange(
        { content: added.content, settings: added.settings },
        inverse,
        alwaysValid,
      ),
    );
    expect(undone.content).toEqual(content);
  });

  it("inverts a condition meter edit into an edit restoring the before meter", () => {
    const content = fixture();
    const edited = {
      ...asRecord(rulesAt(content, "condition_meters").health),
      max: 6,
    };
    const change: RulesetChange = {
      kind: "meter",
      operation: "edit",
      targetId: "health",
      object: edited,
    };
    const appliedEdit = applied(
      applyChange({ content, settings: {} }, change, alwaysValid),
    );
    const inverse = invertChange(change, appliedEdit.before, appliedEdit.after);

    expect(inverse.operation).toBe("edit");
    expect(inverse.object).toEqual(appliedEdit.before);
    const undone = applied(
      applyChange(
        { content: appliedEdit.content, settings: appliedEdit.settings },
        inverse,
        alwaysValid,
      ),
    );
    expect(undone.content).toEqual(content);
  });

  it("inverts a setting edit into an edit restoring the before value", () => {
    const settings = { actionTotalCap: 12 };
    const change: RulesetChange = {
      kind: "setting",
      operation: "edit",
      targetId: "actionTotalCap",
      value: 8,
    };
    const appliedEdit = applied(
      applyChange(
        { content: fixture(), settings },
        change,
        alwaysValid,
      ),
    );
    const inverse = invertChange(change, appliedEdit.before, appliedEdit.after);

    expect(inverse).toEqual({
      kind: "setting",
      operation: "edit",
      targetId: "actionTotalCap",
      value: 12,
    });
    const undone = applied(
      applyChange(
        { content: appliedEdit.content, settings: appliedEdit.settings },
        inverse,
        alwaysValid,
      ),
    );
    expect(undone.settings).toEqual(settings);
  });

  it("inverts a setting remove into an add of the before value", () => {
    const settings = { actionTotalCap: 12 };
    const change: RulesetChange = {
      kind: "setting",
      operation: "remove",
      targetId: "actionTotalCap",
    };
    const removed = applied(
      applyChange(
        { content: fixture(), settings },
        change,
        alwaysValid,
      ),
    );
    const inverse = invertChange(change, removed.before, removed.after);

    expect(inverse).toEqual({
      kind: "setting",
      operation: "add",
      targetId: "actionTotalCap",
      value: 12,
    });
    const undone = applied(
      applyChange(
        { content: removed.content, settings: removed.settings },
        inverse,
        alwaysValid,
      ),
    );
    expect(undone.settings).toEqual(settings);
  });

  it("inverts an edit of a malformed stored setting back to that stored value, not away", () => {
    const change: RulesetChange = {
      kind: "setting",
      operation: "edit",
      targetId: "actionTotalCap",
      value: 8,
    };
    // A null stored before is a stored (malformed) value, not an absence:
    // the inverse is an edit back to it, which applying then refuses as
    // wrongly typed instead of silently dropping the setting.
    const inverse = invertChange(change, null, 8);

    expect(inverse).toEqual({
      kind: "setting",
      operation: "edit",
      targetId: "actionTotalCap",
      value: null,
    });
    const settings = { actionTotalCap: 8 };
    const result = applyChange(
      { content: fixture(), settings },
      inverse,
      alwaysValid,
    );
    expect(refused(result)).toContain("number");
    expect(settings).toEqual({ actionTotalCap: 8 });
  });

  it("inverts a remove of a malformed rules entry back to an add of it", () => {
    const change: RulesetChange = {
      kind: "stat",
      operation: "remove",
      targetId: "edge",
    };
    const inverse = invertChange(change, null, null);

    expect(inverse).toEqual({
      kind: "stat",
      operation: "add",
      targetId: "edge",
      object: null,
    });
  });
});

/**
 * Undo at the change-module seam (#322): `undoChange` over a recorded
 * change (the change as recorded, with its before/after) restores the
 * original content and settings for every kind, records a removed
 * object's index on the recorded change (decision #328), and refuses
 * when the object has changed since the change was applied (#307).
 */
describe("undoChange (#322)", () => {
  const settingsFixture = (): RulesetSettings => ({ actionTotalCap: 12 });

  function undone(result: ReturnType<typeof undoChange>) {
    if ("refused" in result) throw new Error(result.refused);
    return result;
  }

  const undoCases: Array<{
    name: string;
    change: RulesetChange;
    inverseOperation: RulesetChange["operation"];
  }> = [
    {
      name: "an added move",
      change: {
        kind: "move",
        operation: "add",
        targetId: newMove._id,
        parentId: "move_category:invented/combat/advanced",
        object: newMove,
      },
      inverseOperation: "remove",
    },
    {
      name: "an edited move",
      change: {
        kind: "move",
        operation: "edit",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
        object: {
          _id: "move:invented/combat/strike",
          type: "move",
          name: "Strike Hard",
          text: "Hit it harder.",
        },
      },
      inverseOperation: "edit",
    },
    {
      name: "a removed move",
      change: {
        kind: "move",
        operation: "remove",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
      },
      inverseOperation: "add",
    },
    {
      name: "an added oracle table",
      change: {
        kind: "oracle-table",
        operation: "add",
        targetId: newOracle._id,
        parentId: "oracle_collection:invented/action",
        object: newOracle,
      },
      inverseOperation: "remove",
    },
    {
      name: "an edited oracle table",
      change: {
        kind: "oracle-table",
        operation: "edit",
        targetId: "oracle_rollable:invented/action/explore",
        parentId: "oracle_collection:invented/action",
        object: {
          _id: "oracle_rollable:invented/action/explore",
          type: "oracle_rollable",
          oracle_type: "table_text",
          name: "Explore a place",
          dice: "1d6",
          rows: [],
        },
      },
      inverseOperation: "edit",
    },
    {
      name: "a removed oracle table",
      change: {
        kind: "oracle-table",
        operation: "remove",
        targetId: "oracle_rollable:invented/action/explore",
        parentId: "oracle_collection:invented/action",
      },
      inverseOperation: "add",
    },
    {
      name: "an added asset",
      change: {
        kind: "asset",
        operation: "add",
        targetId: newAsset._id,
        parentId: "asset_collection:invented/companions",
        object: newAsset,
      },
      inverseOperation: "remove",
    },
    {
      name: "an edited asset",
      change: {
        kind: "asset",
        operation: "edit",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
        object: {
          _id: "asset:invented/companions/cat",
          type: "asset",
          name: "Cat (old)",
        },
      },
      inverseOperation: "edit",
    },
    {
      name: "a removed asset",
      change: {
        kind: "asset",
        operation: "remove",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
      },
      inverseOperation: "add",
    },
    {
      name: "an added stat",
      change: {
        kind: "stat",
        operation: "add",
        targetId: "grit",
        object: newStat,
      },
      inverseOperation: "remove",
    },
    {
      name: "an edited stat",
      change: {
        kind: "stat",
        operation: "edit",
        targetId: "edge",
        object: { label: "Edge (old)", description: "Changed." },
      },
      inverseOperation: "edit",
    },
    {
      name: "a removed stat",
      change: { kind: "stat", operation: "remove", targetId: "edge" },
      inverseOperation: "add",
    },
    {
      name: "an added condition meter",
      change: {
        kind: "meter",
        operation: "add",
        targetId: "supply",
        object: newMeter,
      },
      inverseOperation: "remove",
    },
    {
      name: "an edited condition meter",
      change: {
        kind: "meter",
        operation: "edit",
        targetId: "health",
        object: { ...newMeter, label: "Health", max: 6 },
      },
      inverseOperation: "edit",
    },
    {
      name: "a removed condition meter",
      change: { kind: "meter", operation: "remove", targetId: "health" },
      inverseOperation: "add",
    },
    {
      name: "an added setting",
      change: {
        kind: "setting",
        operation: "add",
        targetId: "progressTracks",
        value: ["Oath", "Trail"],
      },
      inverseOperation: "remove",
    },
    {
      name: "an edited setting",
      change: {
        kind: "setting",
        operation: "edit",
        targetId: "actionTotalCap",
        value: 8,
      },
      inverseOperation: "edit",
    },
    {
      name: "a removed setting",
      change: {
        kind: "setting",
        operation: "remove",
        targetId: "actionTotalCap",
      },
      inverseOperation: "add",
    },
  ];

  for (const { name, change, inverseOperation } of undoCases) {
    it(`undoes ${name} and gets the original content and settings back`, () => {
      const content = fixture();
      const settings = settingsFixture();
      const appliedChangeResult = applied(
        applyChange({ content, settings }, change, alwaysValid),
      );
      const recorded = recordedChange(change, appliedChangeResult.beforeIndex);

      const result = undone(
        undoChange(
          {
            content: appliedChangeResult.content,
            settings: appliedChangeResult.settings,
          },
          {
            change: recorded,
            before: appliedChangeResult.before,
            after: appliedChangeResult.after,
          },
          alwaysValid,
        ),
      );

      expect(result.inverse.operation).toBe(inverseOperation);
      expect(result.inverse.kind).toBe(change.kind);
      expect(result.inverse.targetId).toBe(change.targetId);
      expect(result.content).toEqual(content);
      expect(result.settings).toEqual(settings);
      // The undo's own before/after are the recorded after/before.
      expect(result.before).toEqual(appliedChangeResult.after);
      expect(result.after).toEqual(appliedChangeResult.before);
    });
  }

  // Stored content is jsonb, which does not keep a JS object's key
  // order, so these in-memory tests check the entries an undo restores
  // (order aside) and the index it records; the order storage actually
  // keeps is checked by the live round-trip test.
  it("restores a removed move when it is undone, recording the index it occupied", () => {
    const content = fixture();
    const combat = asRecord(asRecord(content.moves).combat);
    const contents = asRecord(combat.contents) as Record<string, unknown>;
    contents.guard = {
      _id: "move:invented/combat/guard",
      type: "move",
      name: "Guard",
      text: "Hold.",
    };
    contents.parry = {
      _id: "move:invented/combat/parry",
      type: "move",
      name: "Parry",
      text: "Turn it.",
    };
    const originalKeys = Object.keys(contents);
    expect(originalKeys).toEqual(["strike", "guard", "parry"]);

    const change: RulesetChange = {
      kind: "move",
      operation: "remove",
      targetId: "move:invented/combat/guard",
      parentId: "move_category:invented/combat",
    };
    const removed = applied(applyTo(content, change, alwaysValid));
    expect(removed.beforeIndex).toBe(1);

    const recorded = recordedChange(change, removed.beforeIndex);
    expect(recorded.index).toBe(1);
    const inverse = invertChange(recorded, removed.before, removed.after);
    expect(inverse.index).toBe(1);

    const result = undone(
      undoChange(
        { content: removed.content, settings: {} },
        { change: recorded, before: removed.before, after: removed.after },
        alwaysValid,
      ),
    );

    expect(
      [...Object.keys(contentsAt(result.content, "moves", "combat"))].sort(),
    ).toEqual([...originalKeys].sort());
    expect(result.content).toEqual(content);
  });

  it("restores a removed object of every kind when it is undone, recording its index", () => {
    const cases: Array<{
      name: string;
      setup: () => {
        content: RulesetContent;
        settings: RulesetSettings;
        change: RulesetChange;
        keys: (result: {
          content: RulesetContent;
          settings: RulesetSettings;
        }) => string[];
      };
    }> = [
      {
        name: "oracle table",
        setup: () => {
          const content = fixture();
          const contents = contentsAt(content, "oracles", "action");
          contents.search = {
            _id: "oracle_rollable:invented/action/search",
            type: "oracle_rollable",
            oracle_type: "table_text",
            name: "Search",
            dice: "1d6",
            rows: [],
          };
          contents.escape = newOracle;
          return {
            content,
            settings: {},
            change: {
              kind: "oracle-table",
              operation: "remove",
              targetId: "oracle_rollable:invented/action/search",
              parentId: "oracle_collection:invented/action",
            },
            keys: (result) =>
              Object.keys(contentsAt(result.content, "oracles", "action")),
          };
        },
      },
      {
        name: "asset",
        setup: () => {
          const content = fixture();
          const contents = contentsAt(content, "assets", "companions");
          contents.dog = newAsset;
          contents.bird = {
            _id: "asset:invented/companions/bird",
            type: "asset",
            name: "Bird",
          };
          return {
            content,
            settings: {},
            change: {
              kind: "asset",
              operation: "remove",
              targetId: "asset:invented/companions/dog",
              parentId: "asset_collection:invented/companions",
            },
            keys: (result) =>
              Object.keys(contentsAt(result.content, "assets", "companions")),
          };
        },
      },
      {
        name: "stat",
        setup: () => {
          const content = fixture();
          const stats = rulesAt(content, "stats");
          stats.grit = newStat;
          stats.focus = { label: "Focus", description: "Attention." };
          return {
            content,
            settings: {},
            change: { kind: "stat", operation: "remove", targetId: "grit" },
            keys: (result) =>
              Object.keys(rulesAt(result.content, "stats")),
          };
        },
      },
      {
        name: "condition meter",
        setup: () => {
          const content = fixture();
          const meters = rulesAt(content, "condition_meters");
          meters.supply = newMeter;
          meters.morale = { ...newMeter, label: "Morale" };
          return {
            content,
            settings: {},
            change: {
              kind: "meter",
              operation: "remove",
              targetId: "supply",
            },
            keys: (result) =>
              Object.keys(rulesAt(result.content, "condition_meters")),
          };
        },
      },
      {
        name: "setting",
        setup: () => ({
          content: fixture(),
          settings: {
            actionTotalCap: 12,
            progressTracks: ["Oath", "Trail"],
            oracleThresholds: {},
          },
          change: {
            kind: "setting",
            operation: "remove",
            targetId: "progressTracks",
          } as RulesetChange,
          keys: (result) => Object.keys(result.settings),
        }),
      },
    ];

    for (const { name, setup } of cases) {
      const { content, settings, change, keys } = setup();
      const originalKeys = keys({ content, settings });
      expect(originalKeys[1], name).toBeDefined();

      const removed = applied(
        applyChange({ content, settings }, change, alwaysValid),
      );
      expect(removed.beforeIndex, name).toBe(1);
      const recorded = recordedChange(change, removed.beforeIndex);
      const result = undone(
        undoChange(
          { content: removed.content, settings: removed.settings },
          { change: recorded, before: removed.before, after: removed.after },
          alwaysValid,
        ),
      );

      expect([...keys(result)].sort(), name).toEqual(
        [...originalKeys].sort(),
      );
      expect(result.content, name).toEqual(content);
      expect(result.settings, name).toEqual(settings);
    }
  });

  it("adds an object at the change's index without dropping the existing entry", () => {
    const result = applied(
      applyTo(
        fixture(),
        {
          kind: "move",
          operation: "add",
          targetId: "move:invented/combat/sneak",
          parentId: "move_category:invented/combat",
          object: {
            _id: "move:invented/combat/sneak",
            type: "move",
            name: "Sneak",
            text: "Avoid it.",
          },
          index: 0,
        },
        alwaysValid,
      ),
    );

    expect(
      [...Object.keys(contentsAt(result.content, "moves", "combat"))].sort(),
    ).toEqual(["sneak", "strike"]);
    expect(result.beforeIndex).toBeNull();
  });

  it("refuses an add whose index is not a non-negative integer", () => {
    for (const index of [-1, 1.5]) {
      const message = refused(
        applyTo(
          fixture(),
          {
            kind: "move",
            operation: "add",
            targetId: "move:invented/combat/sneak",
            parentId: "move_category:invented/combat",
            object: {
              _id: "move:invented/combat/sneak",
              type: "move",
              name: "Sneak",
              text: "Avoid it.",
            },
            index,
          },
          alwaysValid,
        ),
      );
      expect(message).toContain("index");
    }
  });

  it("records no index for a change that is not a remove", () => {
    const change: RulesetChange = {
      kind: "move",
      operation: "add",
      targetId: newMove._id,
      parentId: "move_category:invented/combat/advanced",
      object: newMove,
    };

    expect(recordedChange(change, 2)).toBe(change);
    expect(recordedChange(change, null)).toBe(change);
  });

  const changedSinceCases: Array<{
    name: string;
    first: RulesetChange;
    later: (appliedFirst: ReturnType<typeof applyChange>) => RulesetChange;
    targetText: string;
  }> = [
    {
      name: "a move edited again after it was edited",
      first: {
        kind: "move",
        operation: "edit",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
        object: {
          _id: "move:invented/combat/strike",
          type: "move",
          name: "Strike Hard",
          text: "Hit it harder.",
        },
      },
      later: () => ({
        kind: "move",
        operation: "edit",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
        object: {
          _id: "move:invented/combat/strike",
          type: "move",
          name: "Strike Harder",
          text: "Hit it hardest.",
        },
      }),
      targetText: "move:invented/combat/strike",
    },
    {
      name: "an added move edited after it was added",
      first: {
        kind: "move",
        operation: "add",
        targetId: newMove._id,
        parentId: "move_category:invented/combat/advanced",
        object: newMove,
      },
      later: () => ({
        kind: "move",
        operation: "edit",
        targetId: newMove._id,
        parentId: "move_category:invented/combat/advanced",
        object: { ...newMove, name: "Sneak (edited)" },
      }),
      targetText: newMove._id,
    },
    {
      name: "a removed oracle table re-added differently",
      first: {
        kind: "oracle-table",
        operation: "remove",
        targetId: "oracle_rollable:invented/action/explore",
        parentId: "oracle_collection:invented/action",
      },
      later: (appliedFirst) => ({
        kind: "oracle-table",
        operation: "add",
        targetId: "oracle_rollable:invented/action/explore",
        parentId: "oracle_collection:invented/action",
        object: {
          ...(appliedFirst as { before: Record<string, unknown> }).before,
          name: "Explore somewhere else",
        },
      }),
      targetText: "oracle_rollable:invented/action/explore",
    },
    {
      name: "a stat edited again after it was edited",
      first: {
        kind: "stat",
        operation: "edit",
        targetId: "edge",
        object: { label: "Edge (old)", description: "Changed." },
      },
      later: () => ({
        kind: "stat",
        operation: "edit",
        targetId: "edge",
        object: { label: "Edge (newer)", description: "Changed again." },
      }),
      targetText: "edge",
    },
    {
      name: "an added condition meter edited after it was added",
      first: {
        kind: "meter",
        operation: "add",
        targetId: "supply",
        object: newMeter,
      },
      later: () => ({
        kind: "meter",
        operation: "edit",
        targetId: "supply",
        object: { ...newMeter, max: 9 },
      }),
      targetText: "supply",
    },
    {
      name: "a setting changed again after it was changed",
      first: {
        kind: "setting",
        operation: "edit",
        targetId: "actionTotalCap",
        value: 8,
      },
      later: () => ({
        kind: "setting",
        operation: "edit",
        targetId: "actionTotalCap",
        value: 9,
      }),
      targetText: "actionTotalCap",
    },
    {
      name: "a removed setting re-added differently",
      first: {
        kind: "setting",
        operation: "remove",
        targetId: "actionTotalCap",
      },
      later: () => ({
        kind: "setting",
        operation: "add",
        targetId: "actionTotalCap",
        value: 7,
      }),
      targetText: "actionTotalCap",
    },
    {
      name: "an asset edited again after it was edited",
      first: {
        kind: "asset",
        operation: "edit",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
        object: {
          _id: "asset:invented/companions/cat",
          type: "asset",
          name: "Cat (old)",
        },
      },
      later: () => ({
        kind: "asset",
        operation: "edit",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
        object: {
          _id: "asset:invented/companions/cat",
          type: "asset",
          name: "Cat (newer)",
        },
      }),
      targetText: "asset:invented/companions/cat",
    },
    {
      name: "an added move removed by a later change",
      first: {
        kind: "move",
        operation: "add",
        targetId: newMove._id,
        parentId: "move_category:invented/combat/advanced",
        object: newMove,
      },
      later: () => ({
        kind: "move",
        operation: "remove",
        targetId: newMove._id,
        parentId: "move_category:invented/combat/advanced",
      }),
      targetText: newMove._id,
    },
    {
      name: "an edited move removed by a later change",
      first: {
        kind: "move",
        operation: "edit",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
        object: {
          _id: "move:invented/combat/strike",
          type: "move",
          name: "Strike Hard",
          text: "Hit it harder.",
        },
      },
      later: () => ({
        kind: "move",
        operation: "remove",
        targetId: "move:invented/combat/strike",
        parentId: "move_category:invented/combat",
      }),
      targetText: "move:invented/combat/strike",
    },
  ];

  for (const { name, first, later, targetText } of changedSinceCases) {
    it(`refuses to undo ${name}`, () => {
      const appliedFirst = applied(
        applyChange(
          { content: fixture(), settings: settingsFixture() },
          first,
          alwaysValid,
        ),
      );
      const appliedLater = applied(
        applyChange(
          {
            content: appliedFirst.content,
            settings: appliedFirst.settings,
          },
          later(appliedFirst),
          alwaysValid,
        ),
      );
      const recorded = recordedChange(first, appliedFirst.beforeIndex);

      const result = undoChange(
        {
          content: appliedLater.content,
          settings: appliedLater.settings,
        },
        {
          change: recorded,
          before: appliedFirst.before,
          after: appliedFirst.after,
        },
        alwaysValid,
      );

      expect("refused" in result).toBe(true);
      if ("refused" in result) {
        expect(result.refused).toContain("has changed since");
        expect(result.refused).toContain(targetText);
      }
    });
  }
});
