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
  checkAssistantProposal,
  type AssistantProposalCheck,
} from "./assistantProposals";

/** The problem a refused check names, failing the test when it passed. */
function problemOf(result: AssistantProposalCheck): string {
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
