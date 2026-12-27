/**
 * Unit tests for the GM assistant proposal shape check (#407, spec #251).
 *
 * Seam: `checkAssistantProposal` over invented proposals — the model-
 * supplied value in, `{ ok: true, proposal }` or `{ problem }` naming
 * the first shape problem out. This is the check the GM assistant
 * server, the proposal cards and later proposal kinds share, so its
 * verdicts are the contract they all read. What this misses: the
 * server's tool-call gathering, the linked-world check and saving
 * (covered in the gm-assistant proposals server tests) and applying a
 * proposal (the card's Apply).
 */
import { describe, expect, it } from "vitest";

import {
  checkAssistantPostDraft,
  checkAssistantProposal,
  type AssistantPostDraftCheck,
  type AssistantProposalCheck,
} from "./assistantProposals";

/** The problem a refused check names, failing the test when it passed. */
function problemOf(result: AssistantProposalCheck): string {
  expect("problem" in result).toBe(true);
  return "problem" in result ? result.problem : "";
}

/** The problem a refused post-draft check names, failing when it passed. */
function draftProblemOf(result: AssistantPostDraftCheck): string {
  expect("problem" in result).toBe(true);
  return "problem" in result ? result.problem : "";
}

const npcProposal = {
  kind: "npc",
  name: "Mara Fenwick",
  voice: "Low and unhurried; calls everyone 'love'.",
};

describe("checkAssistantProposal", () => {
  it("accepts an NPC proposal with a name and a voice", () => {
    const result = checkAssistantProposal(npcProposal);
    expect(result).toEqual({ ok: true, proposal: npcProposal });
  });

  it("refuses a non-object", () => {
    for (const value of [null, undefined, 42, "npc", ["npc"]]) {
      expect(problemOf(checkAssistantProposal(value))).toMatch(/object/);
    }
  });

  it("refuses an unknown kind", () => {
    expect(
      problemOf(checkAssistantProposal({ kind: "dragon", name: "Smaug" })),
    ).toMatch(/kind/);
    expect(problemOf(checkAssistantProposal({ name: "No kind" }))).toMatch(
      /kind/,
    );
  });

  it("refuses an NPC proposal without a name", () => {
    expect(
      problemOf(checkAssistantProposal({ kind: "npc", voice: "Growls." })),
    ).toMatch(/name/);
  });

  it("refuses an NPC proposal with a blank name", () => {
    expect(
      problemOf(
        checkAssistantProposal({ kind: "npc", name: "   ", voice: "Growls." }),
      ),
    ).toMatch(/name/);
  });

  it("refuses an NPC proposal without a voice", () => {
    expect(
      problemOf(checkAssistantProposal({ kind: "npc", name: "Mara" })),
    ).toMatch(/voice/);
  });

  it("refuses an NPC proposal with a blank voice", () => {
    expect(
      problemOf(
        checkAssistantProposal({ kind: "npc", name: "Mara", voice: "  " }),
      ),
    ).toMatch(/voice/);
  });

  it("refuses an NPC proposal whose voice is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({ kind: "npc", name: "Mara", voice: 42 }),
      ),
    ).toMatch(/voice/);
  });

  it("refuses an NPC proposal whose name is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({ kind: "npc", name: 42, voice: "Growls." }),
      ),
    ).toMatch(/name/);
  });
});

// NPC edit proposals (#418): the model names the existing NPC and the
// changed fields; the server resolves the NPC and enriches the saved
// payload with its id and the current values.
describe("checkAssistantProposal npc-edit (#418)", () => {
  const edit = {
    kind: "npc-edit",
    name: "Mira Vale",
    changes: { voice: "Gruff and quick.", notes: "She now fears the harbourmaster." },
  };

  it("accepts an edit naming an NPC with changed fields", () => {
    const result = checkAssistantProposal(edit);
    expect(result).toEqual({ ok: true, proposal: edit });
  });

  it("accepts the server-enriched saved shape (npcId and current values)", () => {
    const saved = {
      ...edit,
      npcId: "55555555-5555-4555-8555-aaaaaaaaaaaa",
      current: { voice: "Speaks softly.", notes: "She ferries travellers." },
    };
    const result = checkAssistantProposal(saved);
    expect(result).toEqual({ ok: true, proposal: saved });
  });

  it("accepts a blank notes change (clearing the notes)", () => {
    const result = checkAssistantProposal({
      kind: "npc-edit",
      name: "Mira Vale",
      changes: { notes: "" },
    });
    expect("ok" in result && result.ok).toBe(true);
  });

  it("refuses an edit without a name", () => {
    expect(
      problemOf(
        checkAssistantProposal({ kind: "npc-edit", changes: { voice: "Gruff." } }),
      ),
    ).toMatch(/name/);
  });

  it("refuses an edit with a blank name", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "npc-edit",
          name: "  ",
          changes: { voice: "Gruff." },
        }),
      ),
    ).toMatch(/name/);
  });

  it("refuses an edit without changes", () => {
    expect(
      problemOf(checkAssistantProposal({ kind: "npc-edit", name: "Mira Vale" })),
    ).toMatch(/changes/);
  });

  it("refuses an edit whose changes are not an object", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "npc-edit",
          name: "Mira Vale",
          changes: "gruff",
        }),
      ),
    ).toMatch(/changes/);
  });

  it("refuses an edit whose changes name no known field", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "npc-edit",
          name: "Mira Vale",
          changes: { hatSize: 42 },
        }),
      ),
    ).toMatch(/field/);
  });

  it("refuses a changed field that is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "npc-edit",
          name: "Mira Vale",
          changes: { voice: 42 },
        }),
      ),
    ).toMatch(/voice/);
  });

  it("refuses a blank changed row field", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "npc-edit",
          name: "Mira Vale",
          changes: { voice: "  " },
        }),
      ),
    ).toMatch(/voice/);
  });
});

// Location, lore and note proposals (#408): text items the model
// proposes as name plus optional long text, each created through the
// GM's own calls when applied.
describe("checkAssistantProposal location, lore and note (#408)", () => {
  it("accepts a location proposal with a name, description and GM details", () => {
    const location = {
      kind: "location",
      name: "The Sunken Kee",
      description: "A drowned keep in the mere.",
      gmDetails: "The keeper still walks the walls at night.",
    };
    expect(checkAssistantProposal(location)).toEqual({
      ok: true,
      proposal: location,
    });
  });

  it("accepts a location proposal with only a name", () => {
    const location = { kind: "location", name: "The Sunken Kee" };
    expect(checkAssistantProposal(location)).toEqual({
      ok: true,
      proposal: location,
    });
  });

  it("refuses a location proposal without a name", () => {
    expect(
      problemOf(
        checkAssistantProposal({ kind: "location", description: "A keep." }),
      ),
    ).toMatch(/name/);
  });

  it("refuses a location proposal with a blank name", () => {
    expect(
      problemOf(checkAssistantProposal({ kind: "location", name: "  " })),
    ).toMatch(/name/);
  });

  it("refuses a location proposal whose description is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "location",
          name: "The Sunken Kee",
          description: 42,
        }),
      ),
    ).toMatch(/description/);
  });

  it("refuses a location proposal whose GM details are not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "location",
          name: "The Sunken Kee",
          gmDetails: { secret: true },
        }),
      ),
    ).toMatch(/gmDetails/);
  });

  it("accepts a lore proposal with a name and text", () => {
    const lore = {
      kind: "lore",
      name: "The Drowning of the Kee",
      text: "The keep sank in a single night, they say.",
    };
    expect(checkAssistantProposal(lore)).toEqual({ ok: true, proposal: lore });
  });

  it("accepts a lore proposal with only a name", () => {
    const lore = { kind: "lore", name: "The Drowning of the Kee" };
    expect(checkAssistantProposal(lore)).toEqual({ ok: true, proposal: lore });
  });

  it("refuses a lore proposal without a name", () => {
    expect(
      problemOf(checkAssistantProposal({ kind: "lore", text: "It sank." })),
    ).toMatch(/name/);
  });

  it("refuses a lore proposal whose text is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "lore",
          name: "The Drowning of the Kee",
          text: 42,
        }),
      ),
    ).toMatch(/text/);
  });

  it("accepts a note proposal with a name and a body", () => {
    const note = {
      kind: "note",
      name: "Session secrets",
      body: "The harbourmaster knows more than he says.",
    };
    expect(checkAssistantProposal(note)).toEqual({ ok: true, proposal: note });
  });

  it("accepts a note proposal with only a name (GM-only by default)", () => {
    const note = { kind: "note", name: "Session secrets" };
    expect(checkAssistantProposal(note)).toEqual({ ok: true, proposal: note });
  });

  it("accepts a note proposal shared with players", () => {
    const note = {
      kind: "note",
      name: "Party rumours",
      body: "Everyone saw the lights.",
      shared: true,
    };
    expect(checkAssistantProposal(note)).toEqual({ ok: true, proposal: note });
  });

  it("refuses a note proposal without a name", () => {
    expect(
      problemOf(checkAssistantProposal({ kind: "note", body: "Secrets." })),
    ).toMatch(/name/);
  });

  it("refuses a note proposal whose body is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "note",
          name: "Session secrets",
          body: 42,
        }),
      ),
    ).toMatch(/body/);
  });

  it("refuses a note proposal whose shared flag is not a boolean", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "note",
          name: "Session secrets",
          shared: "yes",
        }),
      ),
    ).toMatch(/shared/);
  });
});

// Location, lore and note edit proposals (#419): the model names the
// existing item and the changed fields; the server resolves the item in
// this campaign (its world, or its notes) and enriches the saved payload
// with the item's id and the changed fields' current values.
describe("checkAssistantProposal location, lore and note edits (#419)", () => {
  const locationEdit = {
    kind: "location-edit",
    name: "The Sunken Kee",
    changes: {
      description: "A drowned keep in the mere.",
      gmDetails: "The keeper still walks the walls at night.",
    },
  };

  it("accepts a location edit naming a location with changed fields", () => {
    expect(checkAssistantProposal(locationEdit)).toEqual({
      ok: true,
      proposal: locationEdit,
    });
  });

  it("accepts a location edit's server-enriched saved shape (locationId and current values)", () => {
    const saved = {
      ...locationEdit,
      locationId: "55555555-5555-4555-8555-aaaaaaaaaaaa",
      current: {
        description: "A keep in the mere.",
        gmDetails: "The keeper walks at night.",
      },
    };
    expect(checkAssistantProposal(saved)).toEqual({ ok: true, proposal: saved });
  });

  it("accepts a blank description change (clearing the description)", () => {
    const result = checkAssistantProposal({
      kind: "location-edit",
      name: "The Sunken Kee",
      changes: { description: "" },
    });
    expect("ok" in result && result.ok).toBe(true);
  });

  it("refuses a location edit without a name", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "location-edit",
          changes: { description: "A keep." },
        }),
      ),
    ).toMatch(/name/);
  });

  it("refuses a location edit without changes", () => {
    expect(
      problemOf(
        checkAssistantProposal({ kind: "location-edit", name: "The Sunken Kee" }),
      ),
    ).toMatch(/changes/);
  });

  it("refuses a location edit whose changes name no known field", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "location-edit",
          name: "The Sunken Kee",
          changes: { hatSize: 42 },
        }),
      ),
    ).toMatch(/field/);
  });

  it("refuses a location edit whose description change is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "location-edit",
          name: "The Sunken Kee",
          changes: { description: 42 },
        }),
      ),
    ).toMatch(/description/);
  });

  it("refuses a location edit with a blank name change", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "location-edit",
          name: "The Sunken Kee",
          changes: { name: "  " },
        }),
      ),
    ).toMatch(/name/);
  });

  const loreEdit = {
    kind: "lore-edit",
    name: "The Drowning of the Kee",
    changes: { text: "The keep sank in a single night, they say." },
  };

  it("accepts a lore edit naming an entry with changed fields", () => {
    expect(checkAssistantProposal(loreEdit)).toEqual({
      ok: true,
      proposal: loreEdit,
    });
  });

  it("accepts a lore edit's server-enriched saved shape (loreId and current values)", () => {
    const saved = {
      ...loreEdit,
      loreId: "66666666-6666-4666-8666-aaaaaaaaaaaa",
      current: { text: "The keep sank, they say." },
    };
    expect(checkAssistantProposal(saved)).toEqual({ ok: true, proposal: saved });
  });

  it("refuses a lore edit whose text change is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "lore-edit",
          name: "The Drowning of the Kee",
          changes: { text: 42 },
        }),
      ),
    ).toMatch(/text/);
  });

  const noteEdit = {
    kind: "note-edit",
    name: "Session secrets",
    changes: {
      body: "The harbourmaster knows far more than he says.",
      shared: true,
    },
  };

  it("accepts a note edit naming a note with changed fields", () => {
    expect(checkAssistantProposal(noteEdit)).toEqual({
      ok: true,
      proposal: noteEdit,
    });
  });

  it("accepts a note edit's server-enriched saved shape (noteId and current values)", () => {
    const saved = {
      ...noteEdit,
      noteId: "77777777-7777-4777-8777-aaaaaaaaaaaa",
      current: {
        body: "The harbourmaster knows more than he says.",
        shared: false,
      },
    };
    expect(checkAssistantProposal(saved)).toEqual({ ok: true, proposal: saved });
  });

  it("refuses a note edit whose shared change is not a boolean", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "note-edit",
          name: "Session secrets",
          changes: { shared: "yes" },
        }),
      ),
    ).toMatch(/shared/);
  });

  it("refuses a note edit whose body change is not text", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          kind: "note-edit",
          name: "Session secrets",
          changes: { body: 42 },
        }),
      ),
    ).toMatch(/body/);
  });

  it("refuses a note edit whose current shared value is not a boolean", () => {
    expect(
      problemOf(
        checkAssistantProposal({
          ...noteEdit,
          noteId: "77777777-7777-4777-8777-aaaaaaaaaaaa",
          current: { shared: "no" },
        }),
      ),
    ).toMatch(/shared/);
  });
});

// Post drafts (#409): the draft tool's payload, checked with the same
// contract the campaign-item kinds set — the server checks every call
// before saving it, and the card reads a saved payload field for field
// through the same check.
describe("checkAssistantPostDraft", () => {
  const draft = {
    kind: "post-draft",
    channel: "Out of character",
    text: "What do you make of the keeper's offer?",
  };

  it("accepts a post draft naming a channel with its text", () => {
    expect(checkAssistantPostDraft(draft)).toEqual({
      ok: true,
      proposal: draft,
    });
  });

  it("accepts a post draft enriched with the channel's id", () => {
    const enriched = {
      ...draft,
      channelId: "55555555-5555-4555-8555-aaaaaaaaaaaa",
    };
    expect(checkAssistantPostDraft(enriched)).toEqual({
      ok: true,
      proposal: enriched,
    });
  });

  it("refuses a non-object", () => {
    for (const value of [null, undefined, 42, "draft", ["draft"]]) {
      expect(draftProblemOf(checkAssistantPostDraft(value))).toMatch(/object/);
    }
  });

  it("refuses a payload that is not a post draft", () => {
    expect(
      draftProblemOf(checkAssistantPostDraft({ kind: "npc", name: "Mara" })),
    ).toMatch(/kind/);
    expect(
      draftProblemOf(
        checkAssistantPostDraft({ channel: "Out of character", text: "Hi" }),
      ),
    ).toMatch(/kind/);
  });

  it("refuses a post draft without a channel", () => {
    expect(
      draftProblemOf(
        checkAssistantPostDraft({ kind: "post-draft", text: "Hi" }),
      ),
    ).toMatch(/channel/);
  });

  it("refuses a post draft with a blank channel", () => {
    expect(
      draftProblemOf(
        checkAssistantPostDraft({
          kind: "post-draft",
          channel: "  ",
          text: "Hi",
        }),
      ),
    ).toMatch(/channel/);
  });

  it("refuses a post draft without text", () => {
    expect(
      draftProblemOf(
        checkAssistantPostDraft({
          kind: "post-draft",
          channel: "Out of character",
        }),
      ),
    ).toMatch(/text/);
  });

  it("refuses a post draft with blank text", () => {
    expect(
      draftProblemOf(
        checkAssistantPostDraft({
          kind: "post-draft",
          channel: "Out of character",
          text: " ",
        }),
      ),
    ).toMatch(/text/);
  });

  it("refuses a post draft whose channelId is not text", () => {
    expect(
      draftProblemOf(checkAssistantPostDraft({ ...draft, channelId: 42 })),
    ).toMatch(/channelId/);
  });

  it("keeps refusing a post draft as a campaign-item kind", () => {
    // The propose_campaign_item tool must not smuggle a draft through:
    // its own check still names the kind unknown.
    expect(problemOf(checkAssistantProposal(draft))).toMatch(/kind/);
  });
});

// The fields the server owns (#412, #422): a model writes its arguments
// and never a serving flag, so the check drops the auto mark. Without
// that, a reply carrying `auto: true` would have its proposal applied
// without a click even in explicit mode — the default the spec promises —
// and #422's kinds would slip past the boundary auto-apply draws.
describe("the fields the server owns", () => {
  it("drops an auto mark a model wrote into an NPC proposal, keeping the rest", () => {
    expect(checkAssistantProposal({ ...npcProposal, auto: true })).toEqual({
      ok: true,
      proposal: npcProposal,
    });
  });

  it("drops it on a location and on a note edit too", () => {
    expect(
      checkAssistantProposal({
        kind: "location",
        name: "The Sunken Keep",
        description: "A drowned keep in the mere.",
        auto: true,
      }),
    ).toEqual({
      ok: true,
      proposal: {
        kind: "location",
        name: "The Sunken Keep",
        description: "A drowned keep in the mere.",
      },
    });
    expect(
      checkAssistantProposal({
        kind: "note-edit",
        name: "Secrets",
        changes: { body: "The harbourmaster knows far more." },
        noteId: "77777777-7777-4777-8777-aaaaaaaaaaaa",
        auto: true,
      }),
    ).toEqual({
      ok: true,
      proposal: {
        kind: "note-edit",
        name: "Secrets",
        changes: { body: "The harbourmaster knows far more." },
        noteId: "77777777-7777-4777-8777-aaaaaaaaaaaa",
      },
    });
  });

  it("drops it from a post draft, which is never applied by itself", () => {
    const draft = {
      kind: "post-draft",
      channel: "Out of character",
      text: "What do you make of the keeper's offer?",
    };
    expect(checkAssistantPostDraft({ ...draft, auto: true })).toEqual({
      ok: true,
      proposal: draft,
    });
  });

  it("keeps the other fields a kind does not name, as before", () => {
    // Only the server's own fields go: a later ticket's field survives
    // the check, so a saved proposal is never re-refused by it.
    const enriched = { ...npcProposal, laterField: "kept" };
    expect(checkAssistantProposal(enriched)).toEqual({
      ok: true,
      proposal: enriched,
    });
  });
});
