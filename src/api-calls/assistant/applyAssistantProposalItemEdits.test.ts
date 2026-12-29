import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_PROPOSALS_TABLE,
  applyAssistantProposal,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import { getSupabaseClient } from "config/supabase.config";
import { getCampaign } from "api-calls/campaign/getCampaign";
import { updateLocation } from "api-calls/world/locations/updateLocation";
import { updateLore } from "api-calls/world/lore/updateLore";
import { updateNote } from "api-calls/notes/updateNote";
import { updateNoteShared } from "api-calls/notes/updateNoteShared";
import { ensureWorldItemNotes } from "api-calls/world/worldNotes";
import {
  campaignNoteRef,
  noteDocumentStore,
  worldNoteRef,
} from "api-calls/notes/noteDocument";

vi.mock("config/supabase.config");
vi.mock("api-calls/campaign/getCampaign");
vi.mock("api-calls/world/locations/updateLocation");
vi.mock("api-calls/world/lore/updateLore");
vi.mock("api-calls/notes/updateNote");
vi.mock("api-calls/notes/updateNoteShared");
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
const mockedUpdateLocation = vi.mocked(updateLocation);
const mockedUpdateLore = vi.mocked(updateLore);
const mockedUpdateNote = vi.mocked(updateNote);
const mockedUpdateNoteShared = vi.mocked(updateNoteShared);
const mockedEnsureNotes = vi.mocked(ensureWorldItemNotes);
const mockedReplaceText = vi.mocked(noteDocumentStore.replaceText);

// Seam under test: applyAssistantProposal's location-edit, lore-edit
// and note-edit branches (#419) — which of the GM's own calls carry the
// changed fields, and that body text goes through the Note document
// module's session write, never a direct contents write. The boundaries
// (campaign read, item updates, note ids, note sessions) are mocked;
// the proposal state write goes through the stubbed client.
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
  mockedUpdateLocation.mockResolvedValue(undefined);
  mockedUpdateLore.mockResolvedValue(undefined);
  mockedUpdateNote.mockResolvedValue(undefined);
  mockedUpdateNoteShared.mockResolvedValue(undefined);
  mockedEnsureNotes.mockResolvedValue({ publicNoteId: "pub-1", gmNoteId: "gm-1" });
  mockedReplaceText.mockResolvedValue(undefined);
});

function editProposal(
  kind: string,
  payload: Record<string, unknown>,
  overrides: Partial<AssistantProposalDocument> = {}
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

describe("applyAssistantProposal location-edit (#419)", () => {
  it("updates only the changed fields: the name through the GM's own call, the notes through the note session", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal("location-edit", {
        name: "The Sunken Kee",
        locationId: "location-1",
        changes: {
          name: "The Drowned Kee",
          description: "A keep drowned in the mere.",
          gmDetails: "The keeper walks the walls at dawn.",
        },
        current: { name: "The Sunken Kee" },
      }),
    });
    expect(mockedUpdateLocation).toHaveBeenCalledTimes(1);
    expect(mockedUpdateLocation).toHaveBeenCalledWith({
      worldId: "world-1",
      locationId: "location-1",
      location: { name: "The Drowned Kee" },
    });
    expect(mockedEnsureNotes).toHaveBeenCalledWith("world-1", "location", "location-1");
    expect(mockedReplaceText).toHaveBeenCalledTimes(2);
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      "A keep drowned in the mere."
    );
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("gm-1"),
      "The keeper walks the walls at dawn."
    );
    // The only row write is the proposal's own state: no contents table
    // is written directly.
    expect(state.updated).toEqual([
      { table: ASSISTANT_PROPOSALS_TABLE, columns: { state: "applied", problem: null } },
    ]);
  });

  it("opens no note session when only the name changed", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal("location-edit", {
        name: "The Sunken Kee",
        locationId: "location-1",
        changes: { name: "The Drowned Kee" },
        current: { name: "The Sunken Kee" },
      }),
    });
    expect(mockedUpdateLocation).toHaveBeenCalledTimes(1);
    expect(mockedEnsureNotes).not.toHaveBeenCalled();
    expect(mockedReplaceText).not.toHaveBeenCalled();
  });

  it("refuses an edit proposal that names no location id", async () => {
    await expect(
      applyAssistantProposal({
        campaignId: "campaign-1",
        proposal: editProposal("location-edit", {
          name: "The Sunken Kee",
          changes: { description: "A keep." },
        }),
      })
    ).rejects.toThrow(/location/i);
    expect(mockedUpdateLocation).not.toHaveBeenCalled();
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

describe("applyAssistantProposal lore-edit (#419)", () => {
  it("updates only the changed fields through the GM's own calls", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal("lore-edit", {
        name: "The Drowning",
        loreId: "lore-1",
        changes: { text: "The keep sank in a single night, and rose again." },
        current: { text: "The keep sank in a single night." },
      }),
    });
    expect(mockedUpdateLore).not.toHaveBeenCalled();
    expect(mockedEnsureNotes).toHaveBeenCalledWith("world-1", "lore", "lore-1");
    expect(mockedReplaceText).toHaveBeenCalledTimes(1);
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      "The keep sank in a single night, and rose again."
    );
    expect(state.updated).toEqual([
      { table: ASSISTANT_PROPOSALS_TABLE, columns: { state: "applied", problem: null } },
    ]);
  });

  it("renames the entry through the GM's own lore call when the name changed", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal("lore-edit", {
        name: "The Drowning",
        loreId: "lore-1",
        changes: { name: "The Rising" },
        current: { name: "The Drowning" },
      }),
    });
    expect(mockedUpdateLore).toHaveBeenCalledWith({
      worldId: "world-1",
      loreId: "lore-1",
      lore: { name: "The Rising" },
    });
    expect(mockedReplaceText).not.toHaveBeenCalled();
  });
});

describe("applyAssistantProposal note-edit (#419)", () => {
  it("updates only the changed fields: title and shared through the GM's own calls, the body through the note session", async () => {
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal("note-edit", {
        name: "Session secrets",
        noteId: "note-1",
        changes: {
          name: "Session secrets (revised)",
          body: "The harbourmaster knows far more than he says.",
          shared: true,
        },
        current: { name: "Session secrets", shared: false },
      }),
    });
    expect(mockedUpdateNote).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      characterId: undefined,
      noteId: "note-1",
      title: "Session secrets (revised)",
    });
    expect(mockedUpdateNoteShared).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      characterId: undefined,
      noteId: "note-1",
      shared: true,
    });
    expect(mockedReplaceText).toHaveBeenCalledTimes(1);
    expect(mockedReplaceText).toHaveBeenCalledWith(
      campaignNoteRef("note-1"),
      "The harbourmaster knows far more than he says."
    );
    expect(state.updated).toEqual([
      { table: ASSISTANT_PROPOSALS_TABLE, columns: { state: "applied", problem: null } },
    ]);
  });

  it("applies a body-only edit in a campaign with no linked world", async () => {
    mockedGetCampaign.mockResolvedValue({
      id: "campaign-1",
      worldId: null,
    } as unknown as Awaited<ReturnType<typeof getCampaign>>);
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal: editProposal("note-edit", {
        name: "Session secrets",
        noteId: "note-1",
        changes: { body: "A new body." },
        current: { body: "An old body." },
      }),
    });
    expect(mockedUpdateNote).not.toHaveBeenCalled();
    expect(mockedUpdateNoteShared).not.toHaveBeenCalled();
    expect(mockedReplaceText).toHaveBeenCalledWith(campaignNoteRef("note-1"), "A new body.");
    expect(state.updated).toEqual([
      { table: ASSISTANT_PROPOSALS_TABLE, columns: { state: "applied", problem: null } },
    ]);
  });

  it("refuses an edit proposal that names no note id", async () => {
    await expect(
      applyAssistantProposal({
        campaignId: "campaign-1",
        proposal: editProposal("note-edit", {
          name: "Session secrets",
          changes: { body: "A new body." },
        }),
      })
    ).rejects.toThrow(/note/i);
    expect(mockedUpdateNote).not.toHaveBeenCalled();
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
