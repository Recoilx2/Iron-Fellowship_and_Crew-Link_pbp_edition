import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_PROPOSALS_TABLE,
  applyAssistantProposal,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import { getSupabaseClient } from "config/supabase.config";
import { getCampaign } from "api-calls/campaign/getCampaign";
import { updateNPC } from "api-calls/world/npcs/updateNPC";
import { ensureWorldItemNotes } from "api-calls/world/worldNotes";
import { noteDocumentStore, worldNoteRef } from "api-calls/notes/noteDocument";

vi.mock("config/supabase.config");
vi.mock("api-calls/campaign/getCampaign");
vi.mock("api-calls/world/npcs/updateNPC");
vi.mock("api-calls/world/worldNotes", () => ({
  ensureWorldItemNotes: vi.fn(),
}));
vi.mock("api-calls/notes/noteDocument", () => ({
  worldNoteRef: (noteId: string) => ({ kind: "world", id: noteId }),
  noteDocumentStore: { replaceText: vi.fn() },
}));

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);
const mockedGetCampaign = vi.mocked(getCampaign);
const mockedUpdateNPC = vi.mocked(updateNPC);
const mockedEnsureNotes = vi.mocked(ensureWorldItemNotes);
const mockedReplaceText = vi.mocked(noteDocumentStore.replaceText);

// Seam under test: applyAssistantProposal's NPC-edit branch — which
// calls carry the changed fields, and that notes go through the Note
// document module's session write, never a direct contents write. The
// boundaries (campaign read, NPC update, note ids, note sessions) are
// mocked; the proposal state write goes through the stubbed client.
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
        const builder = (): unknown => ({
          eq: () => builder(),
          select: () =>
            Promise.resolve({ data: state.updateResult, error: null }),
        });
        return { eq: () => builder() };
      },
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
  mockedGetCampaign.mockResolvedValue({
    id: "campaign-1",
    worldId: "world-1",
  } as unknown as Awaited<ReturnType<typeof getCampaign>>);
  mockedUpdateNPC.mockResolvedValue(undefined);
  mockedEnsureNotes.mockResolvedValue({ publicNoteId: "pub-1", gmNoteId: "gm-1" });
  mockedReplaceText.mockResolvedValue(undefined);
});

function editProposal(
  changes: Record<string, string>,
  overrides: Partial<AssistantProposalDocument> = {}
): AssistantProposalDocument {
  return {
    id: "proposal-1",
    messageId: "reply-1",
    kind: "npc-edit",
    proposal: {
      kind: "npc-edit",
      name: "Mira Vale",
      npcId: "npc-1",
      changes,
      current: {},
    },
    state: "pending",
    problem: null,
    appliedAutomatically: false,
    createdAt: "2026-12-27T00:00:00Z",
    ...overrides,
  };
}

describe("applyAssistantProposal npc-edit (#418)", () => {
  it("updates only the changed row fields through the GM's own NPC call", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal({ voice: "Gruff and quick.", pronouns: "they/them" }),
    });
    expect(mockedUpdateNPC).toHaveBeenCalledTimes(1);
    expect(mockedUpdateNPC).toHaveBeenCalledWith({
      worldId: "world-1",
      npcId: "npc-1",
      npc: { voice: "Gruff and quick.", pronouns: "they/them" },
    });
    // No notes changed: no note session is opened.
    expect(mockedEnsureNotes).not.toHaveBeenCalled();
    expect(mockedReplaceText).not.toHaveBeenCalled();
    // The proposal is marked applied on its row.
    expect(state.updated).toEqual([
      { table: ASSISTANT_PROPOSALS_TABLE, columns: { state: "applied", problem: null } },
    ]);
  });

  it("applies notes changes through the note server session, never a direct write", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal({
        notes: "She now fears the harbourmaster.",
        gmNotes: "She owes the harbourmaster far more than she says.",
      }),
    });
    expect(mockedUpdateNPC).not.toHaveBeenCalled();
    expect(mockedEnsureNotes).toHaveBeenCalledWith("world-1", "npc", "npc-1");
    expect(mockedReplaceText).toHaveBeenCalledTimes(2);
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      "She now fears the harbourmaster."
    );
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("gm-1"),
      "She owes the harbourmaster far more than she says."
    );
    // The only write is the proposal's own state: no contents table is
    // written directly.
    expect(state.updated).toEqual([
      { table: ASSISTANT_PROPOSALS_TABLE, columns: { state: "applied", problem: null } },
    ]);
  });

  it("refuses when the campaign has no linked world", async () => {
    mockedGetCampaign.mockResolvedValue({
      id: "campaign-1",
      worldId: null,
    } as unknown as Awaited<ReturnType<typeof getCampaign>>);
    await expect(
      applyAssistantProposal({
        campaignId: "campaign-1",
        proposal: editProposal({ voice: "Gruff." }),
      })
    ).rejects.toThrow(/world/i);
    expect(mockedUpdateNPC).not.toHaveBeenCalled();
    // The claim landed first, then the refusal released it to pending.
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "applied", problem: null },
      },
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "pending",
          problem: null,
          applied_automatically: false,
        },
      },
    ]);
  });

  it("refuses an edit proposal that names no NPC id", async () => {
    const proposal = editProposal({ voice: "Gruff." });
    proposal.proposal = { kind: "npc-edit", name: "Mira Vale", changes: { voice: "Gruff." } };
    await expect(
      applyAssistantProposal({ campaignId: "campaign-1", proposal })
    ).rejects.toThrow(/npc/i);
    expect(mockedUpdateNPC).not.toHaveBeenCalled();
    // The claim landed first, then the refusal released it to pending.
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "applied", problem: null },
      },
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "pending",
          problem: null,
          applied_automatically: false,
        },
      },
    ]);
  });
});
