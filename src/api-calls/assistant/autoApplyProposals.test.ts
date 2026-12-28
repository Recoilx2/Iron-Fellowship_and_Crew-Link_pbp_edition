import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyAutoProposals,
  isAutoProposal,
  pendingAutoProposals,
} from "api-calls/assistant/autoApplyProposals";
import {
  ASSISTANT_PROPOSALS_TABLE,
  applyAssistantProposal,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import { getSupabaseClient } from "config/supabase.config";
import { getCampaign } from "api-calls/campaign/getCampaign";
import { createNPC } from "api-calls/world/npcs/createNPC";
import { updateNPC } from "api-calls/world/npcs/updateNPC";
import { createLocation } from "api-calls/world/locations/createLocation";
import { updateLocation } from "api-calls/world/locations/updateLocation";
import { createLore } from "api-calls/world/lore/createLore";
import { updateLore } from "api-calls/world/lore/updateLore";
import { addNote } from "api-calls/notes/addNote";
import { updateNote } from "api-calls/notes/updateNote";
import { updateNoteShared } from "api-calls/notes/updateNoteShared";
import { ensureWorldItemNotes } from "api-calls/world/worldNotes";
import {
  campaignNoteRef,
  noteDocumentStore,
  worldNoteRef,
} from "api-calls/notes/noteDocument";
import { checkAssistantProposal } from "../../../supabase/functions/shared/assistantProposals";

vi.mock("config/supabase.config");
vi.mock("api-calls/campaign/getCampaign");
vi.mock("api-calls/world/npcs/createNPC");
vi.mock("api-calls/world/npcs/updateNPC");
vi.mock("api-calls/world/locations/createLocation");
vi.mock("api-calls/world/locations/updateLocation");
vi.mock("api-calls/world/lore/createLore");
vi.mock("api-calls/world/lore/updateLore");
vi.mock("api-calls/notes/addNote");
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
const mockedCreateNPC = vi.mocked(createNPC);
const mockedUpdateNPC = vi.mocked(updateNPC);
const mockedCreateLocation = vi.mocked(createLocation);
const mockedUpdateLocation = vi.mocked(updateLocation);
const mockedCreateLore = vi.mocked(createLore);
const mockedUpdateLore = vi.mocked(updateLore);
const mockedAddNote = vi.mocked(addNote);
const mockedUpdateNote = vi.mocked(updateNote);
const mockedUpdateNoteShared = vi.mocked(updateNoteShared);
const mockedEnsureNotes = vi.mocked(ensureWorldItemNotes);
const mockedReplaceText = vi.mocked(noteDocumentStore.replaceText);

// Seam under test: the auto-apply module (#412, extended by #422) — which
// proposals it reads as auto, and that it applies each through that
// kind's own Apply calls (createNPC, createLocation and updateLocation,
// createLore and updateLore, addNote and updateNote, the same calls the
// world, notes and Apply screens use) with a note body through the Note
// document module's session, then saves the outcome on the proposal row.
// The boundaries (campaign read, each item call, note ids, note sessions,
// the proposal state write and the note-order read) are mocked or
// stubbed; the cards and the thread's wiring are covered by the browser
// spec.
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
      // The campaign-notes order read a note proposal makes before it
      // appends one; every other select reads empty.
      select: () => ({
        eq: () =>
          Promise.resolve({
            data: state.noteOrders.map((order) => ({ sort_order: order })),
            error: null,
          }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
  mockedGetCampaign.mockResolvedValue({
    id: "campaign-1",
    worldId: "world-1",
  } as unknown as Awaited<ReturnType<typeof getCampaign>>);
  mockedCreateNPC.mockResolvedValue("npc-1");
  mockedUpdateNPC.mockResolvedValue(undefined);
  mockedCreateLocation.mockResolvedValue("location-1");
  mockedUpdateLocation.mockResolvedValue(undefined);
  mockedCreateLore.mockResolvedValue("lore-1");
  mockedUpdateLore.mockResolvedValue(undefined);
  mockedAddNote.mockResolvedValue("note-1");
  mockedUpdateNote.mockResolvedValue(undefined);
  mockedUpdateNoteShared.mockResolvedValue(undefined);
  mockedEnsureNotes.mockResolvedValue({
    publicNoteId: "pub-1",
    gmNoteId: "gm-1",
  });
  mockedReplaceText.mockResolvedValue(undefined);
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

  it("writes a proposal once when a second tab applies it after the first (#980)", async () => {
    const proposal = autoNPC("Mara Fenwick");
    await applyAssistantProposal({
      campaignId: "campaign-1",
      proposal,
      appliedAutomatically: true,
    });
    expect(mockedCreateNPC).toHaveBeenCalledTimes(1);

    // The second tab still holds the pending document, but the claim
    // update now matches no pending row: the first tab already claimed
    // it. The second apply refuses, says it was already applied, and
    // writes no second NPC.
    state.updateResult = [];
    await expect(
      applyAssistantProposal({
        campaignId: "campaign-1",
        proposal,
        appliedAutomatically: true,
      })
    ).rejects.toThrow(/already been applied/i);
    expect(mockedCreateNPC).toHaveBeenCalledTimes(1);
  });

  it("reads a proposal another tab already applied as applied, not failed (#980)", async () => {
    // Another tab claimed this auto proposal first, so this tab's claim
    // matches no pending row.
    state.updateResult = [];
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [autoNPC("Mara Fenwick")],
    });

    expect(mockedCreateNPC).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: "proposal-1", state: "applied" });
    // Nothing is saved failed over the other tab's applied row.
    expect(
      state.updated.filter((entry) => entry.columns.state === "failed")
    ).toEqual([]);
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

    // The claim landed, the refusal released it to pending, and the
    // auto failure then saved over that pending row.
    expect(state.updated).toEqual([
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "applied",
          problem: null,
          applied_automatically: true,
        },
      },
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "pending",
          problem: null,
          applied_automatically: false,
        },
      },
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

/** A proposal of any world kind the server marked auto (#422). */
function autoProposal(
  payload: Record<string, unknown>,
  overrides: Partial<AssistantProposalDocument> = {},
): AssistantProposalDocument {
  return proposal({ ...payload, auto: true }, overrides);
}

/** The one row write an auto apply makes: applied, with the flag the card reads. */
const APPLIED_AUTOMATICALLY = {
  table: ASSISTANT_PROPOSALS_TABLE,
  columns: { state: "applied", problem: null, applied_automatically: true },
};

// The kinds #422 adds: the module reads the server's mark on whatever kind
// carries it and applies each through that kind's own Apply calls, so a
// location, a lore entry, a note and every edit are written exactly as a
// click writes them — through the GM's own session.
describe("applying every world kind (#422)", () => {
  const LOCATION_NAME = "The Sunken Kee";
  const DESCRIPTION = "A drowned keep in the mere.";
  const GM_DETAILS = "The keeper still walks the walls at night.";
  const LORE_NAME = "The Drowning";
  const LORE_TEXT = "The keep sank in a single night, they say.";
  const NOTE_TITLE = "Session secrets";
  const NOTE_BODY = "The harbourmaster knows more than he says.";

  it("applies an auto location proposal through Apply's own calls", async () => {
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        autoProposal({
          kind: "location",
          name: LOCATION_NAME,
          description: DESCRIPTION,
          gmDetails: GM_DETAILS,
        }),
      ],
    });

    expect(mockedCreateLocation).toHaveBeenCalledWith({ worldId: "world-1" });
    expect(mockedUpdateLocation).toHaveBeenCalledWith({
      worldId: "world-1",
      locationId: "location-1",
      location: { name: LOCATION_NAME },
    });
    expect(mockedEnsureNotes).toHaveBeenCalledWith(
      "world-1",
      "location",
      "location-1",
    );
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      DESCRIPTION,
    );
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("gm-1"),
      GM_DETAILS,
    );
    expect(state.updated).toEqual([APPLIED_AUTOMATICALLY]);
    expect(results[0]).toMatchObject({
      state: "applied",
      appliedAutomatically: true,
    });
  });

  it("applies an auto lore proposal through Apply's own calls", async () => {
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        autoProposal({ kind: "lore", name: LORE_NAME, text: LORE_TEXT }),
      ],
    });

    expect(mockedCreateLore).toHaveBeenCalledWith({ worldId: "world-1" });
    expect(mockedUpdateLore).toHaveBeenCalledWith({
      worldId: "world-1",
      loreId: "lore-1",
      lore: { name: LORE_NAME },
    });
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      LORE_TEXT,
    );
    expect(state.updated).toEqual([APPLIED_AUTOMATICALLY]);
    expect(results[0]).toMatchObject({
      state: "applied",
      appliedAutomatically: true,
    });
  });

  it("applies an auto note proposal through Apply's own calls", async () => {
    state.noteOrders = [1];
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        autoProposal({ kind: "note", name: NOTE_TITLE, body: NOTE_BODY }),
      ],
    });

    expect(mockedAddNote).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      order: 2,
      shared: false,
    });
    expect(mockedUpdateNote).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      characterId: undefined,
      noteId: "note-1",
      title: NOTE_TITLE,
    });
    expect(mockedReplaceText).toHaveBeenCalledWith(
      campaignNoteRef("note-1"),
      NOTE_BODY,
    );
    expect(state.updated).toEqual([APPLIED_AUTOMATICALLY]);
    expect(results[0]).toMatchObject({
      state: "applied",
      appliedAutomatically: true,
    });
  });

  it("applies an auto note edit, its body through the note session", async () => {
    const NEW_BODY = "The harbourmaster knows far more.";
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        autoProposal({
          kind: "note-edit",
          name: NOTE_TITLE,
          changes: {
            name: "Session secrets, revised",
            shared: true,
            body: NEW_BODY,
          },
          noteId: "note-1",
        }),
      ],
    });

    expect(mockedUpdateNote).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      characterId: undefined,
      noteId: "note-1",
      title: "Session secrets, revised",
    });
    expect(mockedUpdateNoteShared).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      characterId: undefined,
      noteId: "note-1",
      shared: true,
    });
    // The body goes through the Note document module's session, so a GM
    // with the note open keeps the change — never a direct saved write.
    expect(mockedReplaceText).toHaveBeenCalledWith(
      campaignNoteRef("note-1"),
      NEW_BODY,
    );
    expect(state.updated).toEqual([APPLIED_AUTOMATICALLY]);
    expect(results[0]).toMatchObject({
      state: "applied",
      appliedAutomatically: true,
    });
  });

  it("applies auto NPC, location and lore edits through Apply's own calls", async () => {
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        autoProposal({
          kind: "npc-edit",
          name: "Mara Fenwick",
          changes: { voice: "Quicker now.", notes: "Keeps a tally on the wall." },
          npcId: "npc-1",
        }),
        autoProposal(
          {
            kind: "location-edit",
            name: LOCATION_NAME,
            changes: { name: "The Drowned Keep", gmDetails: "Dawn, not night." },
            locationId: "location-1",
          },
          { id: "proposal-2" },
        ),
        autoProposal(
          {
            kind: "lore-edit",
            name: LORE_NAME,
            changes: { name: "The Long Drowning", text: LORE_TEXT },
            loreId: "lore-1",
          },
          { id: "proposal-3" },
        ),
      ],
    });

    // The NPC's row fields through updateNPC, its notes through the note
    // session, exactly as the Apply button updates them.
    expect(mockedUpdateNPC).toHaveBeenCalledWith({
      worldId: "world-1",
      npcId: "npc-1",
      npc: { voice: "Quicker now." },
    });
    expect(mockedEnsureNotes).toHaveBeenCalledWith("world-1", "npc", "npc-1");
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      "Keeps a tally on the wall.",
    );
    expect(mockedUpdateLocation).toHaveBeenCalledWith({
      worldId: "world-1",
      locationId: "location-1",
      location: { name: "The Drowned Keep" },
    });
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("gm-1"),
      "Dawn, not night.",
    );
    expect(mockedUpdateLore).toHaveBeenCalledWith({
      worldId: "world-1",
      loreId: "lore-1",
      lore: { name: "The Long Drowning" },
    });
    expect(mockedReplaceText).toHaveBeenCalledWith(
      worldNoteRef("pub-1"),
      LORE_TEXT,
    );
    expect(state.updated).toEqual([
      APPLIED_AUTOMATICALLY,
      APPLIED_AUTOMATICALLY,
      APPLIED_AUTOMATICALLY,
    ]);
    expect(results.map((entry) => entry.state)).toEqual([
      "applied",
      "applied",
      "applied",
    ]);
  });

  it("saves a refused note edit as failed with a generic message", async () => {
    // A note this GM may not write: their own call refuses it, so nothing
    // is written and the card says the apply failed, without the refusal's
    // own wording (which can name rules, ids or rows).
    mockedUpdateNoteShared.mockRejectedValue(
      new Error("new row violates row-level security policy"),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [
        autoProposal({
          kind: "note-edit",
          name: NOTE_TITLE,
          changes: { shared: true, body: "A body that must not land." },
          noteId: "note-1",
        }),
      ],
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ state: "failed" });
    expect(results[0].problem).toMatch(/could not be applied/i);
    expect(results[0].problem).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(results[0].problem).not.toMatch(/row-level security/i);
    expect(mockedReplaceText).not.toHaveBeenCalled();
    // The claim landed, the refusal released it to pending, and the
    // auto failure then saved over that pending row.
    expect(state.updated).toEqual([
      APPLIED_AUTOMATICALLY,
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "pending",
          problem: null,
          applied_automatically: false,
        },
      },
      {
        table: ASSISTANT_PROPOSALS_TABLE,
        columns: {
          state: "failed",
          problem: expect.stringMatching(/could not be applied/i),
        },
      },
    ]);
    logged.mockRestore();
  });

  it("never applies a mark the shape check dropped as the model's own", async () => {
    // A model can write `auto` in its tool-call arguments, but the shared
    // check drops it before the server saves anything: what the browser
    // reads back carries no mark, so an explicit-approval campaign applies
    // nothing without a click.
    const checked = checkAssistantProposal({
      kind: "location",
      name: LOCATION_NAME,
      description: DESCRIPTION,
      auto: true,
    });
    if (!("ok" in checked)) {
      throw new Error("expected the shape check to accept the proposal");
    }
    const forged = proposal(
      checked.proposal as unknown as Record<string, unknown>,
    );

    expect(isAutoProposal(forged)).toBe(false);
    const results = await applyAutoProposals({
      campaignId: "campaign-1",
      proposals: [forged],
    });

    expect(results).toEqual([]);
    expect(mockedCreateLocation).not.toHaveBeenCalled();
    expect(mockedUpdateLocation).not.toHaveBeenCalled();
    expect(state.updated).toEqual([]);
  });
});
