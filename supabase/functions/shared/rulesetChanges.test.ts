/**
 * Unit tests for applying ruleset changes (#310).
 *
 * Seam: `applyChange` / `invertChange` over an invented Datasworn-shaped
 * fixture — pure functions in, new content plus before/after (or a refusal)
 * out. What this catches: add/edit/remove for moves, oracle tables and
 * assets (including a nested move category), refusals naming the missing
 * parent or object, the caller validator's first problem passed through
 * verbatim, the input never mutated, and inverse changes undoing each
 * operation. What it misses: a real Datasworn schema check (the browser's
 * Ajv validator is the caller's to pass; here a stub stands in for it).
 */
import { describe, expect, it } from "vitest";

import {
  applyChange,
  invertChange,
  type RulesetChange,
  type RulesetContent,
} from "./rulesetChanges";

const alwaysValid = () => "";

function fixture(): RulesetContent {
  return {
    _id: "invented",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title: "Invented Ruleset",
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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

describe("applyChange — refusals", () => {
  it("refuses an add naming a missing move category", () => {
    const message = refused(
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      applyChange(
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
      const result = applied(applyChange(content, change, alwaysValid));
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
      applyChange(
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
    if (result.before) result.before.name = "tampered before";
    if (result.after) result.after.name = "tampered after";

    expect(content).toEqual(snapshot);
    expect(contentsAt(result.content, "moves", "combat").strike.name).toBe(
      "Strike Hard",
    );
    expect(result.before?.name).toBe("tampered before");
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
    const added = applied(applyChange(content, change, alwaysValid));
    const inverse = invertChange(change, added.before, added.after);

    expect(inverse).toEqual({
      kind: "move",
      operation: "remove",
      targetId: newMove._id,
      parentId: "move_category:invented/combat/advanced",
    });
    const undone = applied(applyChange(added.content, inverse, alwaysValid));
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
    const appliedEdit = applied(applyChange(content, change, alwaysValid));
    const inverse = invertChange(change, appliedEdit.before, appliedEdit.after);

    expect(inverse.operation).toBe("edit");
    expect(inverse.object).toEqual(appliedEdit.before);
    const undone = applied(
      applyChange(appliedEdit.content, inverse, alwaysValid),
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
    const removed = applied(applyChange(content, change, alwaysValid));
    const inverse = invertChange(change, removed.before, removed.after);

    expect(inverse).toEqual({
      kind: "oracle-table",
      operation: "add",
      targetId: "oracle_rollable:invented/action/explore",
      parentId: "oracle_collection:invented/action",
      object: removed.before,
    });
    const undone = applied(applyChange(removed.content, inverse, alwaysValid));
    expect(undone.content).toEqual(content);
  });
});
