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
  type RulesetChange,
  type RulesetContent,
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
