import { describe, expect, it } from "vitest";

import {
  locationGMDetailsRowToDocument,
  type LocationGMDetailsRow,
} from "api-calls/world/locations/_getRef";

// Seam under test: the GM details read model. The location form reads each
// GM field from `fields.<key>`; a campaign started from a playset arrives
// with descriptor, trouble and location features in their own columns (#700).
function row(partial: Partial<LocationGMDetailsRow>): LocationGMDetailsRow {
  return {
    location_id: "location-1",
    fields: null,
    descriptor: null,
    trouble: null,
    location_features: null,
    updated_at: "2026-12-26T00:00:00Z",
    ...partial,
  };
}

describe("location GM details read model", () => {
  it("offers the playset-copied columns as the form's fields", () => {
    const doc = locationGMDetailsRowToDocument(
      row({
        descriptor: "A fog-bound quay",
        trouble: "Smugglers own the harbour master",
        location_features: "Rotting pier",
      })
    );
    expect(doc.fields).toEqual({
      descriptor: "A fog-bound quay",
      trouble: "Smugglers own the harbour master",
      locationFeatures: "Rotting pier",
    });
  });

  it("keeps a hand-made location's fields exactly as stored", () => {
    const doc = locationGMDetailsRowToDocument(
      row({
        fields: { descriptor: "Hand-made", derelictLocation: "Deep Space" },
      })
    );
    expect(doc.fields).toEqual({
      descriptor: "Hand-made",
      derelictLocation: "Deep Space",
    });
  });

  it("lets an edited field win over the copied column, even when cleared", () => {
    const doc = locationGMDetailsRowToDocument(
      row({
        descriptor: "Copied",
        trouble: "Copied trouble",
        fields: { descriptor: "Edited", trouble: "" },
      })
    );
    expect(doc.fields).toEqual({
      descriptor: "Edited",
      trouble: "",
    });
  });

  it("has no fields when nothing is stored", () => {
    expect(locationGMDetailsRowToDocument(row({}))).toEqual({});
  });
});
