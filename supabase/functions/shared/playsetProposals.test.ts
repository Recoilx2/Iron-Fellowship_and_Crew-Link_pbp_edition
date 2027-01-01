/**
 * Unit tests for the playset proposal shape check (#378, #393).
 *
 * Seam: `checkPlaysetProposal` over invented proposals — the model-
 * supplied value in, `{ ok: true, proposal }` or `{ problem }` naming
 * the first shape problem out. This is the check the builder server,
 * the proposal cards and the edit form share, so its verdicts are the
 * contract they all read. What this misses: the server's tool-call
 * gathering and saving (covered in the builder handler tests) and
 * applying a proposal (a later ticket).
 */
import { describe, expect, it } from "vitest";

import {
  checkPlaysetProposal,
  type PlaysetProposalCheck,
} from "./playsetProposals";

/** The problem a refused check names, failing the test when it passed. */
function problemOf(result: PlaysetProposalCheck): string {
  expect("problem" in result).toBe(true);
  return "problem" in result ? result.problem : "";
}

const npcProposal = {
  kind: "npc",
  name: "Mara Fenwick",
  voice: "Low and unhurried; calls everyone 'love'.",
  gmDetails: {
    goal: "Keep the lantern lit through the fog.",
    role: "Harbour guide",
    descriptor: "Weather-beaten, one blind eye.",
    disposition: "Helpful, for a price.",
    activity: "Guides ships in at dusk.",
    firstLook: "A lantern over one shoulder.",
    revealedAspect: "She was once a pirate.",
  },
  notes: {
    public: "# Mara\n\nGuides ships in at dusk.",
    gmOnly: "She is secretly working for the **harbourmaster**.",
  },
};

const locationProposal = {
  kind: "location",
  name: "Lantern Market",
  gmDetails: {
    descriptor: "A night market strung with lanterns.",
    trouble: "The fog takes a stall a night.",
    locationFeatures: "Old lighthouse above the stalls.",
    fields: { entrance: "Under the arch" },
  },
  notes: {
    public: "Stalls and lanterns.",
    gmOnly: "The **fog** is deliberate.",
  },
};

const loreProposal = {
  kind: "lore",
  name: "The Drowning",
  notes: {
    public: "The vale drowned a generation ago.",
  },
};

const randomTableProposal = {
  kind: "random-table",
  name: "Weather Omens",
  dieSize: 6,
  rows: [
    { low: 1, high: 2, result: "Fog closes in." },
    { low: 3, high: 6, result: "The bell tolls." },
  ],
};

const plotStepProposal = {
  kind: "plot-step",
  title: "Find the drowned bell",
  summary: "The party follows the tolling under the lake.",
  details: "The bell rings only at dusk.",
};

const introductionProposal = {
  kind: "introduction",
  introduction:
    "# The Sunken Vale\n\nA vale drowned a generation ago, still tolling under the water.",
};

describe("checkPlaysetProposal (#378)", () => {
  it("accepts an NPC proposal with voice, GM details and Markdown notes", () => {
    expect(checkPlaysetProposal(npcProposal)).toEqual({
      ok: true,
      proposal: npcProposal,
    });
  });

  it("accepts an NPC proposal carrying only a name", () => {
    expect(checkPlaysetProposal({ kind: "npc", name: "Mara Fenwick" })).toEqual({
      ok: true,
      proposal: { kind: "npc", name: "Mara Fenwick" },
    });
  });

  it("accepts a location proposal with GM details and notes", () => {
    expect(checkPlaysetProposal(locationProposal)).toEqual({
      ok: true,
      proposal: locationProposal,
    });
  });

  it("accepts a lore proposal with notes and no GM details", () => {
    expect(checkPlaysetProposal(loreProposal)).toEqual({
      ok: true,
      proposal: loreProposal,
    });
  });

  it("accepts a location proposal naming an uploaded map image (#383)", () => {
    const withImage = {
      ...locationProposal,
      mapBackgroundImageFilename: "harbour-map.png",
    };
    expect(checkPlaysetProposal(withImage)).toEqual({
      ok: true,
      proposal: withImage,
    });
  });

  it("accepts each of the five NPC ranks (#725)", () => {
    for (const rank of [
      "troublesome",
      "dangerous",
      "formidable",
      "extreme",
      "epic",
    ]) {
      const proposal = { kind: "npc", name: "Mara Fenwick", rank };
      expect(checkPlaysetProposal(proposal)).toEqual({
        ok: true,
        proposal,
      });
    }
  });

  it("names an NPC rank that is not one of the five, and a rank on another kind (#725)", () => {
    const badRank = checkPlaysetProposal({
      kind: "npc",
      name: "Mara Fenwick",
      rank: "legendary",
    });
    expect(problemOf(badRank)).toContain("rank");

    const notText = checkPlaysetProposal({
      kind: "npc",
      name: "Mara Fenwick",
      rank: 42,
    });
    expect(problemOf(notText)).toContain("rank");

    const onLocation = checkPlaysetProposal({
      ...locationProposal,
      rank: "epic",
    });
    expect(problemOf(onLocation)).toContain("location");
    expect(problemOf(onLocation)).toContain("rank");

    const onLore = checkPlaysetProposal({ ...loreProposal, rank: "epic" });
    expect(problemOf(onLore)).toContain("lore");
    expect(problemOf(onLore)).toContain("rank");
  });

  it("names a map image name that is not text, is blank, or sits on another kind (#383)", () => {
    const notText = checkPlaysetProposal({
      kind: "location",
      name: "Lantern Market",
      mapBackgroundImageFilename: 42,
    });
    expect(problemOf(notText)).toContain("mapBackgroundImageFilename");

    const blank = checkPlaysetProposal({
      kind: "location",
      name: "Lantern Market",
      mapBackgroundImageFilename: "  ",
    });
    expect(problemOf(blank)).toContain("mapBackgroundImageFilename");

    const onNpc = checkPlaysetProposal({
      ...npcProposal,
      mapBackgroundImageFilename: "harbour-map.png",
    });
    expect(problemOf(onNpc)).toContain("npc");
    expect(problemOf(onNpc)).toContain("mapBackgroundImageFilename");
  });

  it("names a location proposal missing its name", () => {
    const result = checkPlaysetProposal({
      kind: "location",
      notes: { public: "No name here." },
    });
    expect(problemOf(result)).toContain("name");
  });

  it("names a blank name", () => {
    const result = checkPlaysetProposal({ kind: "lore", name: "  " });
    expect(problemOf(result)).toContain("name");
  });

  it("names an unknown kind", () => {
    const result = checkPlaysetProposal({ kind: "widget", name: "Draw" });
    expect(problemOf(result)).toContain("kind");
  });

  it("accepts a random table proposal whose rows cover its die (#393)", () => {
    expect(checkPlaysetProposal(randomTableProposal)).toEqual({
      ok: true,
      proposal: randomTableProposal,
    });
  });

  it("accepts a plot step proposal with a title, summary and details (#393)", () => {
    expect(checkPlaysetProposal(plotStepProposal)).toEqual({
      ok: true,
      proposal: plotStepProposal,
    });
  });

  it("accepts an introduction proposal carrying its text (#393)", () => {
    expect(checkPlaysetProposal(introductionProposal)).toEqual({
      ok: true,
      proposal: introductionProposal,
    });
  });

  it("names the gap in a random table proposal with a hole in its ranges (#393)", () => {
    const result = checkPlaysetProposal({
      kind: "random-table",
      name: "Weather Omens",
      dieSize: 6,
      rows: [
        { low: 1, high: 2, result: "Fog closes in." },
        { low: 4, high: 6, result: "The bell tolls." },
      ],
    });
    expect(problemOf(result)).toContain("Gap");
    expect(problemOf(result)).toContain("3");
  });

  it("names a plot step proposal missing its title (#393)", () => {
    const result = checkPlaysetProposal({
      kind: "plot-step",
      summary: "No title here.",
    });
    expect(problemOf(result)).toContain("title");
  });

  it("names an introduction proposal with blank text (#393)", () => {
    const result = checkPlaysetProposal({
      kind: "introduction",
      introduction: "  ",
    });
    expect(problemOf(result)).toContain("introduction");
  });

  it("refuses a voice on an introduction proposal (#393)", () => {
    const result = checkPlaysetProposal({
      ...introductionProposal,
      voice: "Low and unhurried.",
    });
    expect(problemOf(result)).toContain("an introduction");
    expect(problemOf(result)).toContain("voice");
  });

  it("names a non-object proposal", () => {
    const result = checkPlaysetProposal(["npc"]);
    expect(problemOf(result)).toContain("object");
  });

  it("names a voice that is not text", () => {
    const result = checkPlaysetProposal({
      kind: "npc",
      name: "Mara Fenwick",
      voice: 42,
    });
    expect(problemOf(result)).toContain("voice");
  });

  it("names GM details that are not an object", () => {
    const result = checkPlaysetProposal({
      kind: "npc",
      name: "Mara Fenwick",
      gmDetails: "helpful",
    });
    expect(problemOf(result)).toContain("gmDetails");
  });

  it("names a GM detail field the kind does not carry", () => {
    const result = checkPlaysetProposal({
      kind: "npc",
      name: "Mara Fenwick",
      gmDetails: { trouble: "Fog." },
    });
    expect(problemOf(result)).toContain("trouble");
  });

  it("refuses an NPC GM detail field named 'carry goal' and accepts 'goal' (#679)", () => {
    const carried = checkPlaysetProposal({
      kind: "npc",
      name: "Mara Fenwick",
      gmDetails: { "carry goal": "Keep the lantern lit through the fog." },
    });
    expect(problemOf(carried)).toBe(
      "a npc proposal's gmDetails have no carry goal field",
    );

    const goal = { goal: "Keep the lantern lit through the fog." };
    expect(
      checkPlaysetProposal({
        kind: "npc",
        name: "Mara Fenwick",
        gmDetails: goal,
      }),
    ).toEqual({
      ok: true,
      proposal: { kind: "npc", name: "Mara Fenwick", gmDetails: goal },
    });
  });

  it("names GM details on a lore proposal, which has none", () => {
    const result = checkPlaysetProposal({
      ...loreProposal,
      gmDetails: { descriptor: "Wet." },
    });
    expect(problemOf(result)).toContain("gmDetails");
  });

  it("names notes that are not an object, and a note that is not text", () => {
    const notObject = checkPlaysetProposal({
      kind: "lore",
      name: "The Drowning",
      notes: "text",
    });
    expect(problemOf(notObject)).toContain("notes");

    const notText = checkPlaysetProposal({
      kind: "lore",
      name: "The Drowning",
      notes: { gmOnly: 7 },
    });
    expect(problemOf(notText)).toContain("gmOnly");
  });

  it("names a location fields entry that is not text beside its key", () => {
    const result = checkPlaysetProposal({
      kind: "location",
      name: "Lantern Market",
      gmDetails: { fields: { entrance: 3 } },
    });
    expect(problemOf(result)).toContain("fields");
  });

  it("refuses id, parentLocationId and mapBackgroundImageFilename on a plot step or introduction (#683)", () => {
    const plotStepId = checkPlaysetProposal({
      ...plotStepProposal,
      id: "some-id",
    });
    expect(problemOf(plotStepId)).toContain("plot-step");
    expect(problemOf(plotStepId)).toContain("id");

    const plotStepParent = checkPlaysetProposal({
      ...plotStepProposal,
      parentLocationId: "Old Tower",
    });
    expect(problemOf(plotStepParent)).toContain("plot-step");
    expect(problemOf(plotStepParent)).toContain("parentLocationId");

    const plotStepImage = checkPlaysetProposal({
      ...plotStepProposal,
      mapBackgroundImageFilename: "map.png",
    });
    expect(problemOf(plotStepImage)).toContain("plot-step");
    expect(problemOf(plotStepImage)).toContain("mapBackgroundImageFilename");

    const introId = checkPlaysetProposal({
      ...introductionProposal,
      id: "some-id",
    });
    expect(problemOf(introId)).toContain("introduction");
    expect(problemOf(introId)).toContain("id");

    const introParent = checkPlaysetProposal({
      ...introductionProposal,
      parentLocationId: "Old Tower",
    });
    expect(problemOf(introParent)).toContain("introduction");
    expect(problemOf(introParent)).toContain("parentLocationId");

    const introImage = checkPlaysetProposal({
      ...introductionProposal,
      mapBackgroundImageFilename: "map.png",
    });
    expect(problemOf(introImage)).toContain("introduction");
    expect(problemOf(introImage)).toContain("mapBackgroundImageFilename");
  });

  it("refuses id, parentLocationId and mapBackgroundImageFilename on an NPC, lore entry or random table (#683)", () => {
    const npcId = checkPlaysetProposal({ ...npcProposal, id: "some-id" });
    expect(problemOf(npcId)).toContain("npc");
    expect(problemOf(npcId)).toContain("id");

    const npcParent = checkPlaysetProposal({
      ...npcProposal,
      parentLocationId: "Old Tower",
    });
    expect(problemOf(npcParent)).toContain("npc");
    expect(problemOf(npcParent)).toContain("parentLocationId");

    const npcImage = checkPlaysetProposal({
      ...npcProposal,
      mapBackgroundImageFilename: "map.png",
    });
    expect(problemOf(npcImage)).toContain("npc");
    expect(problemOf(npcImage)).toContain("mapBackgroundImageFilename");

    const loreId = checkPlaysetProposal({ ...loreProposal, id: "some-id" });
    expect(problemOf(loreId)).toContain("lore");
    expect(problemOf(loreId)).toContain("id");

    const loreParent = checkPlaysetProposal({
      ...loreProposal,
      parentLocationId: "Old Tower",
    });
    expect(problemOf(loreParent)).toContain("lore");
    expect(problemOf(loreParent)).toContain("parentLocationId");

    const loreImage = checkPlaysetProposal({
      ...loreProposal,
      mapBackgroundImageFilename: "map.png",
    });
    expect(problemOf(loreImage)).toContain("lore");
    expect(problemOf(loreImage)).toContain("mapBackgroundImageFilename");

    const tableId = checkPlaysetProposal({
      ...randomTableProposal,
      id: "some-id",
    });
    expect(problemOf(tableId)).toContain("random-table");
    expect(problemOf(tableId)).toContain("id");

    const tableParent = checkPlaysetProposal({
      ...randomTableProposal,
      parentLocationId: "Old Tower",
    });
    expect(problemOf(tableParent)).toContain("random-table");
    expect(problemOf(tableParent)).toContain("parentLocationId");

    const tableImage = checkPlaysetProposal({
      ...randomTableProposal,
      mapBackgroundImageFilename: "map.png",
    });
    expect(problemOf(tableImage)).toContain("random-table");
    expect(problemOf(tableImage)).toContain("mapBackgroundImageFilename");
  });

  it("refuses a location id or parentLocationId that is not a uuid (#683)", () => {
    const badId = checkPlaysetProposal({
      kind: "location",
      name: "Keep",
      id: "not-a-uuid",
    });
    expect(problemOf(badId)).toContain("id");
    expect(problemOf(badId)).toContain("uuid");

    const badParent = checkPlaysetProposal({
      kind: "location",
      name: "Keep",
      parentLocationId: "Old Tower",
    });
    expect(problemOf(badParent)).toContain("parentLocationId");
    expect(problemOf(badParent)).toContain("uuid");

    const nonTextId = checkPlaysetProposal({
      kind: "location",
      name: "Keep",
      id: 42,
    });
    expect(problemOf(nonTextId)).toContain("id");
    expect(problemOf(nonTextId)).toContain("uuid");

    const nonTextParent = checkPlaysetProposal({
      kind: "location",
      name: "Keep",
      parentLocationId: 42,
    });
    expect(problemOf(nonTextParent)).toContain("parentLocationId");
    expect(problemOf(nonTextParent)).toContain("uuid");
  });

  it("accepts a location proposal with a uuid id and parentLocationId (#683)", () => {
    const withIds = {
      kind: "location",
      name: "Keep",
      id: "123e4567-e89b-12d3-a456-426614174000",
      parentLocationId: "123e4567-e89b-12d3-a456-426614174001",
    };
    expect(checkPlaysetProposal(withIds)).toEqual({
      ok: true,
      proposal: withIds,
    });
  });

  it("treats JSON null optional fields as absent on a lore proposal (#984)", () => {
    const loreWithNulls = {
      kind: "lore",
      name: "The Drowning",
      voice: null,
      notes: null,
      gmDetails: null,
    };
    expect(checkPlaysetProposal(loreWithNulls)).toEqual({
      ok: true,
      proposal: loreWithNulls,
    });
  });

  it("treats JSON null voice, GM details and notes fields as absent (#984)", () => {
    const npcWithNulls = {
      kind: "npc",
      name: "Mara Fenwick",
      voice: null,
      gmDetails: { goal: null, role: "Harbour guide" },
      notes: { public: null, gmOnly: "She guides ships in at dusk." },
    };
    expect(checkPlaysetProposal(npcWithNulls)).toEqual({
      ok: true,
      proposal: npcWithNulls,
    });

    const locationWithNulls = {
      kind: "location",
      name: "Lantern Market",
      gmDetails: {
        descriptor: null,
        fields: { entrance: null },
      },
      notes: null,
    };
    expect(checkPlaysetProposal(locationWithNulls)).toEqual({
      ok: true,
      proposal: locationWithNulls,
    });
  });

  it("treats JSON null voice, GM details and notes as absent on kinds that do not carry them (#984)", () => {
    const plotStepWithNulls = {
      kind: "plot-step",
      title: "Find the drowned bell",
      summary: null,
      details: null,
      voice: null,
      gmDetails: null,
      notes: null,
    };
    expect(checkPlaysetProposal(plotStepWithNulls)).toEqual({
      ok: true,
      proposal: plotStepWithNulls,
    });

    const introWithNulls = {
      kind: "introduction",
      introduction: "Welcome.",
      voice: null,
      gmDetails: null,
      notes: null,
    };
    expect(checkPlaysetProposal(introWithNulls)).toEqual({
      ok: true,
      proposal: introWithNulls,
    });

    const tableWithNulls = {
      ...randomTableProposal,
      voice: null,
      gmDetails: null,
      notes: null,
    };
    expect(checkPlaysetProposal(tableWithNulls)).toEqual({
      ok: true,
      proposal: tableWithNulls,
    });
  });

  it("treats a JSON null id, parentLocationId or mapBackgroundImageFilename as absent (#683)", () => {
    const nullId = checkPlaysetProposal({
      kind: "npc",
      name: "Mara Fenwick",
      id: null,
    });
    expect("ok" in nullId).toBe(true);

    const nullParent = checkPlaysetProposal({
      kind: "plot-step",
      title: "Arrive",
      parentLocationId: null,
    });
    expect("ok" in nullParent).toBe(true);

    const nullImage = checkPlaysetProposal({
      kind: "introduction",
      introduction: "Welcome.",
      mapBackgroundImageFilename: null,
    });
    expect("ok" in nullImage).toBe(true);
  });
});
