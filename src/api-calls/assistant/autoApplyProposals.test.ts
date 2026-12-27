import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyAutoProposals,
  isAutoProposal,
  pendingAutoProposals,
} from "api-calls/assistant/autoApplyProposals";
import {
  ASSISTANT_PROPOSALS_TABLE,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import { getSupabaseClient } from "config/supabase.config";
import { getCampaign } from "api-calls/campaign/getCampaign";
import { createNPC } from "api-calls/world/npcs/createNPC";

vi.mock("config/supabase.config");
vi.mock("api-calls/campaign/getCampaign");
vi.mock("api-calls/world/npcs/createNPC");

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);
const mockedGetCampaign = vi.mocked(getCampaign);
const mockedCreateNPC = vi.mocked(createNPC);

// Seam under test: the auto-apply module (#412) — which proposals it
// reads as auto, and that it applies one through Apply's own call
// (createNPC, the call the world page and Apply use) and saves the
// outcome on the proposal row. The boundaries (campaign read, NPC
// create, the proposal state write) are mocked or stubbed; the cards and
// the thread's wiring are covered by the browser spec.
const state = {
  updated: [] as Array<{ table: string; columns: Record<string, unknown> }>,
  updateResult: [{ id: "proposal-1" }] as Array<{ id: string }>,
};

beforeEach(() => {
  state.updated = [];
  state.updateResult = [{ id: "proposal-1" }];
  vi.clearAllMocks();
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      update: (columns: Record<string, unknown>) => {
        state.updated.push({ table, columns });
        return {
          eq: () => ({
            select: () =>
              Promise.resolve({ data: state.updateResult, error: null }),
          }),
        };
      },
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
  mockedGetCampaign.mockResolvedValue({
    id: "campaign-1",
    worldId: "world-1",
  } as unknown as Awaited<ReturnType<typeof getCampaign>>);
  mockedCreateNPC.mockResolvedValue("npc-1");
});

function proposal(
  payload: Record<string, unknown>,
  overrides: Partial<AssistantProposalDocument> = {},
): AssistantProposalDocument {
  return {
    id: "proposal-1",
    messageId: "reply-1",
    kind: String(payload.kind),
    proposal: payload,
    state: "pending",
    problem: null,
    appliedAutomatically: false,
    createdAt: "2026-12-27T00:00:00Z",
    ...overrides,
  };
}

/** An NPC proposal the server marked auto (auto-apply was on when it saved it). */
function autoNPC(name: string): AssistantProposalDocument {
  return proposal({ kind: "npc", name, voice: "Low and unhurried.", auto: true });
}

describe("reading the server's auto mark", () => {
  it("reads a marked world proposal as auto, and an unmarked one as not", () => {
    expect(isAutoProposal(autoNPC("Mara Fenwick"))).toBe(true);
    expect(
      isAutoProposal(proposal({ kind: "npc", name: "Mara Fenwick", voice: "Low." }))
    ).toBe(false);
  });

  it("never reads a post draft as auto, whatever its payload says", () => {
    // A draft only ever reaches a composer through the GM's own click.
    expect(
      isAutoProposal(
        proposal({
          kind: "post-draft",
          channel: "Out of character",
          text: "Before the gate.",
          auto: true,
        })
      )
    ).toBe(false);
  });

  it("collects the auto proposals still awaiting the GM, in order", () => {
    const proposals = [
      autoNPC("Mara Fenwick"),
      proposal({ kind: "npc", name: "Explicit One", voice: "Loud." }),
      proposal({ kind: "npc", name: "Decided One", voice: "Low.", auto: true }, {
        id: "proposal-2",
        state: "applied",
        appliedAutomatically: true,
      }),
      proposal(
        { kind: "npc", name: "Tomás Reed", voice: "Quick.", auto: true },
        { id: "proposal-3" }
      ),
    ];
    expect(pendingAutoProposals(proposals).map((entry) => entry.id)).toEqual([
      "proposal-1",
      "proposal-3",
    ]);
    expect(
      pendingAutoProposals(proposals).map((entry) =>
        (entry.proposal as Record<string, unknown>).name
      )
    ).toEqual(["Mara Fenwick", "Tomás Reed"]);
  });
});

describe("applying auto proposals", () => {
  it("applies an auto NPC proposal through Apply's own call and saves it applied automatically", async () => {
    const applied: AssistantProposalDocument[] = [];
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [autoNPC("Mara Fenwick")],
      onResult: (document) => applied.push(document),
    });

    // The NPC is created by the GM's own session, in the campaign's
    // linked world, exactly as the Apply button creates it.
    expect(mockedGetCampaign).toHaveBeenCalledWith("campaign-1");
    expect(mockedCreateNPC).toHaveBeenCalledWith({
      worldId: "world-1",
      npc: { name: "Mara Fenwick", voice: "Low and unhurried." },
    });

    // The proposal is saved applied, with the applied-automatically flag
    // the card reads as "Applied automatically".
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "applied",
          problem: null,
          applied_automatically: true,
        },
      },
    ]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: "proposal-1",
      state: "applied",
      appliedAutomatically: true,
    });
    expect(applied).toEqual(results);
  });

  it("saves a refused apply as failed with a generic message and no world change claimed", async () => {
    // A world this GM may not write: the GM's own call refuses it, so
    // nothing is created and the card says the apply failed.
    mockedCreateNPC.mockRejectedValue(
      new Error("new row violates row-level security policy")
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [autoNPC("Mara Fenwick")],
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: "proposal-1", state: "failed" });
    // The message the GM reads is generic, with a reference to the log
    // line: the refusal's own wording never reaches the card.
    expect(results[0].problem).toMatch(/could not be applied/i);
    expect(results[0].problem).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(results[0].problem).not.toMatch(/row-level security/i);

    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "failed",
          problem: expect.stringMatching(/could not be applied/i),
        },
      },
    ]);
    // The failure was logged under the reference the card shows.
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("leaves proposals the server did not mark, and ones already decided, untouched", async () => {
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        proposal({ kind: "npc", name: "Explicit One", voice: "Loud." }),
        proposal({ kind: "npc", name: "Decided One", voice: "Low.", auto: true }, {
          id: "proposal-2",
          state: "applied",
          appliedAutomatically: true,
        }),
      ],
    });

    expect(mockedCreateNPC).not.toHaveBeenCalled();
    expect(state.updated).toEqual([]);
    expect(results).toEqual([]);
  });

  it("applies several auto proposals one after another", async () => {
    mockedCreateNPC
      .mockResolvedValueOnce("npc-1")
      .mockRejectedValueOnce(new Error("refused"));

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        autoNPC("Mara Fenwick"),
        proposal(
          { kind: "npc", name: "Tomás Reed", voice: "Quick.", auto: true },
          { id: "proposal-2" }
        ),
      ],
    });

    expect(mockedCreateNPC).toHaveBeenCalledTimes(2);
    expect(results.map((entry) => [entry.id, entry.state])).toEqual([
      ["proposal-1", "applied"],
      ["proposal-2", "failed"],
    ]);
    logged.mockRestore();
  });
});
