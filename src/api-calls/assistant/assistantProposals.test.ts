import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_PROPOSALS_TABLE,
  PROPOSAL_ALREADY_APPLIED_MESSAGE,
  applyAssistantProposal,
  proposalEventToDocument,
  proposalRowToDocument,
  saveAssistantProposalState,
  type AssistantProposalRow,
} from "api-calls/assistant/assistantProposals";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

// Seam under test: the proposal client module's own shapes — a row read
// into a document, a streamed event read into a document, and the state
// write. The access rules are covered by the live tests; here the
// client is a stub.
const state = {
  updated: [] as Array<{ table: string; columns: Record<string, unknown> }>,
  filters: [] as Array<{ column: string; value: unknown }>,
  updateResult: [{ id: "proposal-1" }] as Array<{ id: string }>,
};

beforeEach(() => {
  state.updated = [];
  state.filters = [];
  state.updateResult = [{ id: "proposal-1" }];
  mockedGetSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      update: (columns: Record<string, unknown>) => {
        state.updated.push({ table, columns });
        const builder = (): unknown => ({
          eq: (column: string, value: unknown) => {
            state.filters.push({ column, value });
            return builder();
          },
          select: () =>
            Promise.resolve({ data: state.updateResult, error: null }),
        });
        return { eq: (column: string, value: unknown) => {
          state.filters.push({ column, value });
          return builder();
        } };
      },
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

function row(overrides: Partial<AssistantProposalRow> = {}): AssistantProposalRow {
  return {
    id: "proposal-1",
    message_id: "reply-1",
    kind: "npc",
    proposal: { kind: "npc", name: "Mara Fenwick", voice: "Low and unhurried." },
    state: "pending",
    problem: null,
    applied_automatically: false,
    created_at: "2026-12-27T00:00:00Z",
    updated_at: "2026-12-27T00:00:00Z",
    ...overrides,
  };
}

describe("proposal row to document", () => {
  it("maps a saved proposal row, keeping its state and problem", () => {
    expect(
      proposalRowToDocument(
        row({ state: "invalid", problem: "an NPC proposal must have a voice" })
      )
    ).toEqual({
      id: "proposal-1",
      messageId: "reply-1",
      kind: "npc",
      proposal: { kind: "npc", name: "Mara Fenwick", voice: "Low and unhurried." },
      state: "invalid",
      problem: "an NPC proposal must have a voice",
      appliedAutomatically: false,
      createdAt: "2026-12-27T00:00:00Z",
    });
  });

  it("reads the applied-automatically flag", () => {
    const document = proposalRowToDocument(
      row({ state: "applied", applied_automatically: true })
    );
    expect(document.state).toBe("applied");
    expect(document.appliedAutomatically).toBe(true);
  });

  it("falls back to pending for a state it does not know", () => {
    expect(proposalRowToDocument(row({ state: "exploded" })).state).toBe(
      "pending"
    );
  });
});

describe("proposal event to document", () => {
  it("maps a streamed pending proposal event", () => {
    expect(
      proposalEventToDocument({
        type: "proposal",
        proposalId: "proposal-1",
        messageId: "reply-1",
        kind: "npc",
        state: "pending",
        proposal: { kind: "npc", name: "Mara Fenwick", voice: "Low." },
      })
    ).toMatchObject({
      id: "proposal-1",
      messageId: "reply-1",
      kind: "npc",
      state: "pending",
      problem: null,
      appliedAutomatically: false,
    });
  });

  it("maps a streamed invalid proposal event with its problem", () => {
    const document = proposalEventToDocument({
      type: "proposal",
      proposalId: "proposal-2",
      messageId: "reply-1",
      kind: "npc",
      state: "invalid",
      proposal: { kind: "npc", name: "Mara Fenwick" },
      problem: "an NPC proposal must have a voice",
    });
    expect(document?.state).toBe("invalid");
    expect(document?.problem).toBe("an NPC proposal must have a voice");
  });

  it("drops an event whose save failed (no proposal id)", () => {
    expect(
      proposalEventToDocument({
        type: "proposal",
        proposalId: null,
        messageId: "reply-1",
        kind: "npc",
        state: "pending",
        proposal: {},
      })
    ).toBeNull();
  });
});

describe("saveAssistantProposalState", () => {
  it("writes the state on the proposal row", async () => {
    await saveAssistantProposalState({
      proposalId: "proposal-1",
      state: "dismissed",
    });
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "dismissed", problem: null },
      },
    ]);
    expect(state.filters).toEqual([{ column: "id", value: "proposal-1" }]);
  });

  it("writes the problem a failed proposal names", async () => {
    await saveAssistantProposalState({
      proposalId: "proposal-1",
      state: "failed",
      problem: "The apply was refused.",
    });
    expect(state.updated[0].columns).toEqual({
      state: "failed",
      problem: "The apply was refused.",
    });
  });

  it("refuses an empty proposal id", async () => {
    await expect(
      saveAssistantProposalState({ proposalId: "  ", state: "applied" })
    ).rejects.toThrow(/proposal/i);
  });

  it("writes only while the row is still in the expected state (#980)", async () => {
    await saveAssistantProposalState({
      proposalId: "proposal-1",
      state: "applied",
      appliedAutomatically: true,
      expectedState: "pending",
    });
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
    // The claim's condition rides beside the id filter, so a row
    // another tab already decided matches nothing.
    expect(state.filters).toEqual([
      { column: "id", value: "proposal-1" },
      { column: "state", value: "pending" },
    ]);
  });

  it("reads a matched-no-row update as not found", async () => {
    state.updateResult = [];
    await expect(
      saveAssistantProposalState({ proposalId: "proposal-1", state: "applied" })
    ).rejects.toThrow(/not found/i);
  });
});

// The settled-document guard in applyAssistantProposal (#980): an
// already-applied proposal refuses locally, with the message the
// click branch reads as settled, and nothing is asked of the database.
describe("applyAssistantProposal local guard", () => {
  it("refuses an already-applied document without writing", async () => {
    await expect(
      applyAssistantProposal({
        campaignId: "campaign-1",
        proposal: proposalRowToDocument(row({ state: "applied" })),
      })
    ).rejects.toThrow(PROPOSAL_ALREADY_APPLIED_MESSAGE);
    expect(state.updated).toEqual([]);
  });

  it("refuses a dismissed document as no longer pending, without writing", async () => {
    await expect(
      applyAssistantProposal({
        campaignId: "campaign-1",
        proposal: proposalRowToDocument(row({ state: "dismissed" })),
      })
    ).rejects.toThrow("This proposal is no longer pending.");
    expect(state.updated).toEqual([]);
  });
});
