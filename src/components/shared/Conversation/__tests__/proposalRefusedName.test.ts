import { describe, expect, it } from "vitest";
import { refusedProposalName } from "../proposalRefusedName";

// Seam under test: the lenient field read a refused card shows beside
// the problem — the name a world proposal named, or the channel a post
// draft named, from one shared helper.
describe("refusedProposalName", () => {
  it("reads the name by default", () => {
    expect(refusedProposalName({ name: "Mara Fenwick" })).toBe("Mara Fenwick");
  });

  it("reads the field it is given", () => {
    expect(refusedProposalName({ channel: "Out of character" }, "channel")).toBe(
      "Out of character"
    );
    expect(refusedProposalName({ name: "Mara Fenwick" }, "name")).toBe(
      "Mara Fenwick"
    );
  });

  it("returns null for a missing, blank or non-string field", () => {
    expect(refusedProposalName({})).toBeNull();
    expect(refusedProposalName({ name: "  " })).toBeNull();
    expect(refusedProposalName({ name: 42 })).toBeNull();
    expect(refusedProposalName({ channel: "ooc" })).toBeNull();
  });

  it("returns null for a non-object payload", () => {
    expect(refusedProposalName(null)).toBeNull();
    expect(refusedProposalName("Mara Fenwick")).toBeNull();
    expect(refusedProposalName([{ name: "Mara Fenwick" }])).toBeNull();
    expect(refusedProposalName(undefined)).toBeNull();
  });
});
