import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_PROPOSALS_TABLE,
  applyAssistantProposal,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import { getSupabaseClient } from "config/supabase.config";
import { getCampaign } from "api-calls/campaign/getCampaign";
import { createLocation } from "api-calls/world/locations/createLocation";
import { updateLocation } from "api-calls/world/locations/updateLocation";
import { createLore } from "api-calls/world/lore/createLore";
import { updateLore } from "api-calls/world/lore/updateLore";
import { addNote } from "api-calls/notes/addNote";
import { updateNote } from "api-calls/notes/updateNote";
import { ensureWorldItemNotes } from "api-calls/world/worldNotes";
import {
  campaignNoteRef,
  noteDocumentStore,
  worldNoteRef,
} from "api-calls/notes/noteDocument";

vi.mock("config/supabase.config");
vi.mock("api-calls/campaign/getCampaign");
vi.mock("api-calls/world/locations/createLocation");
vi.mock("api-calls/world/locations/updateLocation");
vi.mock("api-calls/world/lore/createLore");
vi.mock("api-calls/world/lore/updateLore");
vi.mock("api-calls/notes/addNote");
vi.mock("api-calls/notes/updateNote");
vi.mock("api-calls/world/worldNotes", () => ({
  ensureWorldItemNotes: vi.fn(),
}));
vi.mock("api-calls/notes/noteDocument", () => ({
  worldNoteRef: (noteId: string) => ({ kind: "world", id: noteId }),
  campaignNoteRef: (noteId: string) => ({ kind: "campaign", id: noteId }),
  noteDocumentStore: { replaceText: vi.fn() },
}));

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);
const mockedGetCampaign = vi.mocked(getCampaign);
const mockedCreateLocation = vi.mocked(createLocation);
const mockedUpdateLocation = vi.mocked(updateLocation);
const mockedCreateLore = vi.mocked(createLore);
const mockedUpdateLore = vi.mocked(updateLore);
const mockedAddNote = vi.mocked(addNote);
const mockedUpdateNote = vi.mocked(updateNote);
const mockedEnsureNotes = vi.mocked(ensureWorldItemNotes);
const mockedReplaceText = vi.mocked(noteDocumentStore.replaceText);

// Seam under test: applyAssistantProposal's location, lore and note
// branches (#408) — which of the GM's own calls create the item, and
// that its long text goes through the Note document module's session
// write, never a direct contents write. The boundaries (campaign read,
// item creates and updates, note ids, note sessions) are mocked; the
// proposal state write and the campaign-notes order read go through the
// stubbed client.
const state = {
  updated: [] as Array<{ table: string; columns: Record<string, unknown> }>,
  updateResult: [{ id: "proposal-1" }] as Array<{ id: string }>,
  noteOrders: [] as number[],
};

beforeEach(() => {
  state.updated = [];
  state.updateResult = [{ id: "proposal-1" }];
  state.noteOrders = [];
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
      select: (columns: string) => ({
        eq: () =>
          Promise.resolve({
            data: state.noteOrders.map((order) => ({ sort_order: order })),
            error: null,
          }),
        // The order read selects sort_order; anything else reads empty.
        columns,
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
  mockedGetCampaign.mockResolvedValue({
    id: "campaign-1",
    worldId: "world-1",
  } as unknown as Awaited<ReturnType<typeof getCampaign>>);
  mockedCreateLocation.mockResolvedValue("location-1");
  mockedUpdateLocation.mockResolvedValue(undefined);
  mockedCreateLore.mockResolvedValue("lore-1");
  mockedUpdateLore.mockResolvedValue(undefined);
  mockedAddNote.mockResolvedValue("note-1");
  mockedUpdateNote.mockResolvedValue(undefined);
  mockedEnsureNotes.mockResolvedValue({
    publicNoteId: "pub-1",
    gmNoteId: "gm-1",
  });
  mockedReplaceText.mockResolvedValue(undefined);
});

function itemProposal(
  kind: string,
  payload: Record<string, unknown>,
  overrides: Partial<AssistantProposalDocument> = {},
): AssistantProposalDocument {
  return {
    id: "proposal-1",
    messageId: "reply-1",
    kind,
    proposal: { kind, ...payload },
    state: "pending",
    problem: null,
    appliedAutomatically: false,
    createdAt: "2026-12-27T00:00:00Z",
    ...overrides,
  };
}

describe("applyAssistantProposal location (#408)", () => {
  it("creates the location through the GM's own calls and writes its text to its notes", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: itemProposal("location", {
        name: "The Sunken Kee",
        description: "A drowned keep in the mere.",
        gmDetails: "The keeper still walks the walls at night.",
      }),
    });
    expect(mockedCreateLocation).toHaveBeenCalledWith({ worldId: "world-1" });
    expect(mockedUpdateLocation).toHaveBeenCalledWith({
      worldId: "world-1",
      locationId: "location-1",
      location: { name: "The Sunken Kee" },
    });
    expect(mockedEnsureNotes).toHaveBeenCalledWith(
      "world-1",
      "location",
      "location-1",
    );
    expect(mockedReplaceText).toHaveBeenCalledTimes(2);
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      "A drowned keep in the mere.",
    );
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("gm-1"),
      "The keeper still walks the walls at night.",
    );
    // The only row write is the proposal's own state: no contents table
    // is written directly.
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "applied", problem: null },
      },
    ]);
  });

  it("writes no note text when the proposal carries none", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: itemProposal("location", { name: "The Sunken Kee" }),
    });
    expect(mockedCreateLocation).toHaveBeenCalledTimes(1);
    expect(mockedReplaceText).not.toHaveBeenCalled();
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "applied", problem: null },
      },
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
        proposal: itemProposal("location", { name: "The Sunken Kee" }),
      }),
    ).rejects.toThrow(/world/i);
    expect(mockedCreateLocation).not.toHaveBeenCalled();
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

describe("applyAssistantProposal lore (#408)", () => {
  it("creates the lore entry through the GM's own calls and writes its text to its note", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: itemProposal("lore", {
        name: "The Drowning of the Kee",
        text: "The keep sank in a single night, they say.",
      }),
    });
    expect(mockedCreateLore).toHaveBeenCalledWith({ worldId: "world-1" });
    expect(mockedUpdateLore).toHaveBeenCalledWith({
      worldId: "world-1",
      loreId: "lore-1",
      lore: { name: "The Drowning of the Kee" },
    });
    expect(mockedEnsureNotes).toHaveBeenCalledWith("world-1", "lore", "lore-1");
    expect(mockedReplaceText).toHaveBeenCalledTimes(1);
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      "The keep sank in a single night, they say.",
    );
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "applied", problem: null },
      },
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
        proposal: itemProposal("lore", { name: "The Drowning" }),
      }),
    ).rejects.toThrow(/world/i);
    expect(mockedCreateLore).not.toHaveBeenCalled();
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

describe("applyAssistantProposal note (#408)", () => {
  it("creates a GM-only campaign note by default, with its title and body", async () => {
    state.noteOrders = [1, 2];
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: itemProposal("note", {
        name: "Session secrets",
        body: "The harbourmaster knows more than he says.",
      }),
    });
    // Appended after the existing notes, GM-only unless shared.
    expect(mockedAddNote).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      order: 3,
      shared: false,
    });
    expect(mockedUpdateNote).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      characterId: undefined,
      noteId: "note-1",
      title: "Session secrets",
    });
    expect(mockedReplaceText).toHaveBeenCalledTimes(1);
    expect(mockedReplaceText).toHaveBeenCalledWith(
      campaignNoteRef("note-1"),
      "The harbourmaster knows more than he says.",
    );
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "applied", problem: null },
      },
    ]);
  });

  it("shares the note when the proposal says so", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: itemProposal("note", {
        name: "Party rumours",
        body: "Everyone saw the lights.",
        shared: true,
      }),
    });
    expect(mockedAddNote).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      order: 1,
      shared: true,
    });
  });

  it("applies a note in a campaign with no linked world", async () => {
    mockedGetCampaign.mockResolvedValue({
      id: "campaign-1",
      worldId: null,
    } as unknown as Awaited<ReturnType<typeof getCampaign>>);
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: itemProposal("note", { name: "Session secrets" }),
    });
    expect(mockedAddNote).toHaveBeenCalledTimes(1);
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: { state: "applied", problem: null },
      },
    ]);
  });
});
