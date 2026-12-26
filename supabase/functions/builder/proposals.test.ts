/**
 * Unit tests for the builder's playset proposal tool definition (#679).
 *
 * Seam: `PROPOSE_PLAYSET_ITEM_TOOL`, the exact tool definition offered
 * to the model, checked against the independent field-name literals
 * the shared validator accepts for an NPC and for a location. This is
 * what a real model sees, so a schema that names a field the validator
 * refuses (or omits one it accepts) is a proposal the server refuses
 * for wording alone.
 */
import { describe, expect, it } from "vitest";

import { checkPlaysetProposal } from "../shared/playsetProposals";
import { PROPOSE_PLAYSET_ITEM_TOOL } from "./proposals";

/** The exact NPC GM detail fields the validator accepts (#679). */
const NPC_GM_DETAILS_FIELDS = [
  "goal",
  "role",
  "descriptor",
  "disposition",
  "activity",
  "firstLook",
  "revealedAspect",
];

/** The exact location GM detail fields the validator accepts (#679). */
const LOCATION_GM_DETAILS_FIELDS = [
  "descriptor",
  "trouble",
  "locationFeatures",
  "fields",
];

function gmDetailsSchema(): {
  description: string;
  additionalProperties: unknown;
  properties: Record<string, { type?: unknown; additionalProperties?: unknown }>;
} {
  const properties = PROPOSE_PLAYSET_ITEM_TOOL.parameters
    .properties as Record<string, unknown>;
  const gmDetails = properties.gmDetails as {
    description: string;
    additionalProperties: unknown;
    properties: Record<
      string,
      { type?: unknown; additionalProperties?: unknown }
    >;
  };
  return gmDetails;
}

/** A text value for a GM detail field (`fields` carries text by text). */
function fieldValue(field: string): unknown {
  return field === "fields" ? { entrance: "Under the arch" } : "Text.";
}

describe("PROPOSE_PLAYSET_ITEM_TOOL gmDetails (#679)", () => {
  it("declares exactly the GM detail fields the validator accepts for an npc and a location", () => {
    const gmDetails = gmDetailsSchema();

    expect(Object.keys(gmDetails.properties).sort()).toEqual(
      [...new Set([...NPC_GM_DETAILS_FIELDS, ...LOCATION_GM_DETAILS_FIELDS])].sort(),
    );
    expect(gmDetails.additionalProperties).toBe(false);

    for (const field of NPC_GM_DETAILS_FIELDS) {
      expect(
        checkPlaysetProposal({
          kind: "npc",
          name: "Mara Fenwick",
          gmDetails: { [field]: fieldValue(field) },
        }),
      ).toEqual({
        ok: true,
        proposal: {
          kind: "npc",
          name: "Mara Fenwick",
          gmDetails: { [field]: fieldValue(field) },
        },
      });
    }
    for (const field of LOCATION_GM_DETAILS_FIELDS) {
      expect(
        checkPlaysetProposal({
          kind: "location",
          name: "Lantern Market",
          gmDetails: { [field]: fieldValue(field) },
        }),
      ).toEqual({
        ok: true,
        proposal: {
          kind: "location",
          name: "Lantern Market",
          gmDetails: { [field]: fieldValue(field) },
        },
      });
    }
  });

  it("types every GM detail as text beside `fields`, a text-by-text object", () => {
    const gmDetails = gmDetailsSchema();

    for (const field of Object.keys(gmDetails.properties)) {
      if (field === "fields") continue;
      expect(gmDetails.properties[field].type).toBe("string");
    }
    expect(gmDetails.properties.fields.type).toBe("object");
    expect(gmDetails.properties.fields.additionalProperties).toEqual({
      type: "string",
    });
  });

  it("describes gmDetails without inviting a field named with 'carry'", () => {
    const gmDetails = gmDetailsSchema();

    expect(gmDetails.description.toLowerCase()).not.toContain("carry");
    for (const field of [...NPC_GM_DETAILS_FIELDS, ...LOCATION_GM_DETAILS_FIELDS]) {
      expect(gmDetails.description).toContain(field);
    }
  });
});
