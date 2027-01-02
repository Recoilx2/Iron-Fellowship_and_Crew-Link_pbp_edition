import { describe, expect, it } from "vitest";
import {
  characterAssetRowToDocument,
  type CharacterAssetRow,
} from "./_getRef";

function row(extra: Partial<CharacterAssetRow> = {}): CharacterAssetRow {
  return {
    id: "row-1",
    character_id: "char-1",
    datasworn_id: "asset:trail_craft/path/scout",
    enabled_abilities: { 0: true },
    option_values: {},
    control_values: {},
    sort_order: 2,
    created_at: "2027-01-01T00:00:00Z",
    updated_at: "2027-01-01T00:00:00Z",
    ...extra,
  };
}

describe("characterAssetRowToDocument: the completed marker (#1389)", () => {
  it("reads an old row, with no completed value, as open and unchanged", () => {
    expect(characterAssetRowToDocument(row())).toEqual({
      id: "asset:trail_craft/path/scout",
      enabledAbilities: { 0: true },
      order: 2,
    });
  });

  it("reads completed false as open", () => {
    expect(characterAssetRowToDocument(row({ completed: false }))).not.toHaveProperty(
      "completed",
    );
  });

  it("carries a completed asset, abilities kept", () => {
    expect(characterAssetRowToDocument(row({ completed: true }))).toEqual({
      id: "asset:trail_craft/path/scout",
      enabledAbilities: { 0: true },
      order: 2,
      completed: true,
    });
  });
});
