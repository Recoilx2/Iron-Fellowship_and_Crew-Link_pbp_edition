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
