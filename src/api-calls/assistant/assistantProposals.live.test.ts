import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { updateCampaignGM } from "api-calls/campaign/updateCampaignGM";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { createConversation } from "api-calls/assistant/createConversation";
import { addAssistantMessage } from "api-calls/assistant/addAssistantMessage";
import {
  ASSISTANT_PROPOSALS_TABLE,
  applyAssistantProposal,
  listenToCampaignProposals,
  proposalRowToDocument,
  saveAssistantProposalState,
  type AssistantProposalDocument,
  type AssistantProposalRow,
} from "api-calls/assistant/assistantProposals";
import { addNote } from "api-calls/notes/addNote";
import { CAMPAIGN_NOTES_TABLE } from "api-calls/notes/_getRef";
import {
  createPerson,
  deletePerson,
  liveStackConfig,
  waitFor,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

async function signInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

/**
 * Live database tests for the GM assistant's proposals (ticket #407,
 * spec #251): the conversation's owner reads and writes their
 * proposals, while a co-GM, a player and an outsider read none. The
 * access rules are the migration's row-level policies, so these run
 * against a real stack copy (supabase/tests/live.sh); with no stack
 * they skip, and that script fails on a skip.
 */
describe.skipIf(!config)("gm assistant proposals data layer", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpCampaign(): Promise<{
    gm: LivePerson;
    coGm: LivePerson;
    player: LivePerson;
    outsider: LivePerson;
    campaignId: string;
  }> {
    const gm = await createPerson(cfg, "gm");
    const coGm = await createPerson(cfg, "cogm");
    const player = await createPerson(cfg, "player");
    const outsider = await createPerson(cfg, "outsider");
    people.push(gm, coGm, player, outsider);
    await signInAs(gm);
    const campaignId = await createCampaign({
      uid: gm.userId,
      campaignName: "Proposed quest",
      campaignType: CampaignType.Coop,
    });
    await signOut();
    await signInAs(coGm);
    await joinCampaign({ campaignId });
    await signOut();
    // The founder promotes the second member to co-GM.
    await signInAs(gm);
    await updateCampaignGM({ campaignId, gmId: coGm.userId });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { gm, coGm, player, outsider, campaignId };
  }

  async function readProposalsAs(
    person: LivePerson,
    messageId: string
  ): Promise<AssistantProposalRow[]> {
    const { data, error } = await person.client
      .from(ASSISTANT_PROPOSALS_TABLE)
      .select("*")
      .eq("message_id", messageId);
    expect(error).toBeNull();
    return (data ?? []) as unknown as AssistantProposalRow[];
  }

  it(
    "lets the conversation owner read and write their proposals, and a co-GM, a player and an outsider read none",
    { timeout: 120000 },
    async () => {
      const { gm, coGm, player, outsider, campaignId } = await setUpCampaign();
      await signInAs(gm);

      // The GM's conversation, its reply, and a proposal saved on that
      // reply — exactly what the server writes after a propose tool
      // call, through the GM's own session.
      const conversationId = await createConversation({ campaignId });
      const replyId = await addAssistantMessage({
        conversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
      const { data: inserted, error: insertError } = await getSupabaseClient()
        .from(ASSISTANT_PROPOSALS_TABLE)
        .insert({
          message_id: replyId,
          kind: "npc",
          proposal: {
            kind: "npc",
            name: "Mara Fenwick",
            voice: "Low and unhurried.",
          },
          state: "pending",
        })
        .select("id")
        .single();
      expect(insertError).toBeNull();
      const proposalId = (inserted as { id: string }).id;

      // The owner reads the proposal back, pending, with its payload.
      const mine = await readProposalsAs(gm, replyId);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        id: proposalId,
        message_id: replyId,
        kind: "npc",
        state: "pending",
        problem: null,
        applied_automatically: false,
      });
      expect(mine[0].proposal).toMatchObject({
        kind: "npc",
        name: "Mara Fenwick",
        voice: "Low and unhurried.",
      });

      // The owner writes its outcome: applied from the card.
      await saveAssistantProposalState({
        proposalId,
        state: "applied",
      });
      const applied = await readProposalsAs(gm, replyId);
      expect(applied[0].state).toBe("applied");
      await signOut();

      // A co-GM of the same campaign, a player and an outsider read
      // none of the owner's proposals (each GM instance is all in
      // itself, human decision on #7).
      for (const person of [coGm, player, outsider]) {
        expect(await readProposalsAs(person, replyId)).toEqual([]);
      }

      // Nor can they write: an update matches no row for them, and an
      // insert on the owner's reply is refused by the owner check.
      for (const person of [coGm, player, outsider]) {
        const { data: updated } = await person.client
          .from(ASSISTANT_PROPOSALS_TABLE)
          .update({ state: "dismissed" })
          .eq("id", proposalId)
          .select("id");
        expect(updated ?? []).toEqual([]);
        const { error: refused } = await person.client
          .from(ASSISTANT_PROPOSALS_TABLE)
          .insert({
            message_id: replyId,
            kind: "npc",
            proposal: { kind: "npc", name: "Forged", voice: "Forged." },
            state: "pending",
          });
        expect(refused).not.toBeNull();
      }

      // The owner's row is untouched by all of that.
      expect((await readProposalsAs(gm, replyId))[0].state).toBe("applied");
    }
  );

  async function insertPendingProposal(
    replyId: string,
    name: string
  ): Promise<string> {
    const { data: inserted, error: insertError } = await getSupabaseClient()
      .from(ASSISTANT_PROPOSALS_TABLE)
      .insert({
        message_id: replyId,
        kind: "npc",
        proposal: { kind: "npc", name, voice: "Low and unhurried." },
        state: "pending",
      })
      .select("id")
      .single();
    expect(insertError).toBeNull();
    return (inserted as { id: string }).id;
  }

  it(
    "claims a pending proposal conditionally, and a second claim matches nothing (#980)",
    { timeout: 120000 },
    async () => {
      const { gm, campaignId } = await setUpCampaign();
      await signInAs(gm);
      const conversationId = await createConversation({ campaignId });
      const replyId = await addAssistantMessage({
        conversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
      const proposalId = await insertPendingProposal(replyId, "Mara Fenwick");

      // The claim the apply makes first: pending -> applied, only
      // while the row is still pending, against the real database.
      await saveAssistantProposalState({
        proposalId,
        state: "applied",
        expectedState: "pending",
      });
      expect((await readProposalsAs(gm, replyId))[0].state).toBe("applied");

      // A second tab's claim finds no pending row: it refuses and the
      // settled row is untouched — the filter, not a client flag.
      await expect(
        saveAssistantProposalState({
          proposalId,
          state: "applied",
          expectedState: "pending",
        })
      ).rejects.toThrow(/not found/i);
      expect((await readProposalsAs(gm, replyId))[0].state).toBe("applied");

      // The release a refused write makes: applied -> pending, only
      // while the row is still in the claimed state.
      await saveAssistantProposalState({
        proposalId,
        state: "pending",
        expectedState: "applied",
      });
      expect((await readProposalsAs(gm, replyId))[0].state).toBe("pending");
      await signOut();
    }
  );

  it(
    "follows proposals in every conversation of the campaign (#980)",
    { timeout: 120000 },
    async () => {
      const { gm, campaignId } = await setUpCampaign();
      await signInAs(gm);

      const firstConversationId = await createConversation({ campaignId });
      const firstReplyId = await addAssistantMessage({
        conversationId: firstConversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
      const firstProposalId = await insertPendingProposal(
        firstReplyId,
        "Mara Fenwick"
      );
      const secondConversationId = await createConversation({ campaignId });
      const secondReplyId = await addAssistantMessage({
        conversationId: secondConversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
      const secondProposalId = await insertPendingProposal(
        secondReplyId,
        "Tomás Reed"
      );

      const seen: AssistantProposalDocument[][] = [];
      let loaded = false;
      const unsubscribe = listenToCampaignProposals(
        campaignId,
        {
          onProposals: (proposals) => seen.push(proposals),
          onLoaded: () => {
            loaded = true;
          },
        },
        (error) => {
          throw error;
        }
      );
      try {
        const ids = await waitFor(() => {
          const latest = seen.at(-1);
          if (!loaded || !latest) return null;
          const heard = latest.map((proposal) => proposal.id);
          return heard.includes(firstProposalId) &&
            heard.includes(secondProposalId)
            ? heard
            : null;
        });
        expect(ids).toContain(firstProposalId);
        expect(ids).toContain(secondProposalId);
      } finally {
        unsubscribe();
      }
      await signOut();
    }
  );

  it(
    "does not follow proposals in another campaign of the same GM (#1238)",
    { timeout: 120000 },
    async () => {
      const { gm, campaignId } = await setUpCampaign();
      await signInAs(gm);

      // This campaign's proposal, the positive control the listener
      // must hear.
      const ownConversationId = await createConversation({ campaignId });
      const ownReplyId = await addAssistantMessage({
        conversationId: ownConversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
      const ownProposalId = await insertPendingProposal(
        ownReplyId,
        "Mara Fenwick"
      );

      // A second campaign the same GM runs, with its own conversation,
      // reply and proposal. The GM owns both, so the access rules
      // alone would let every row through: only the listener's
      // campaign filter keeps the foreign proposal out.
      const foreignCampaignId = await createCampaign({
        uid: gm.userId,
        campaignName: "Another proposed quest",
        campaignType: CampaignType.Coop,
      });
      const foreignConversationId = await createConversation({
        campaignId: foreignCampaignId,
      });
      const foreignReplyId = await addAssistantMessage({
        conversationId: foreignConversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
      const foreignProposalId = await insertPendingProposal(
        foreignReplyId,
        "Tomás Reed"
      );

      const seen: AssistantProposalDocument[][] = [];
      let loaded = false;
      const unsubscribe = listenToCampaignProposals(
        campaignId,
        {
          onProposals: (proposals) => seen.push(proposals),
          onLoaded: () => {
            loaded = true;
          },
        },
        (error) => {
          throw error;
        }
      );
      try {
        const ids = await waitFor(() => {
          const latest = seen.at(-1);
          if (!loaded || !latest) return null;
          const heard = latest.map((proposal) => proposal.id);
          return heard.includes(ownProposalId) ? heard : null;
        });
        expect(ids).toContain(ownProposalId);
        expect(ids).not.toContain(foreignProposalId);
      } finally {
        unsubscribe();
      }
      await signOut();
    }
  );

  it(
    "appends a proposed note after this campaign's notes only (#1238)",
    { timeout: 120000 },
    async () => {
      const { gm, campaignId } = await setUpCampaign();
      await signInAs(gm);

      // A second campaign the same GM runs, carrying a far higher
      // note order. The GM owns both campaigns, so only the
      // campaign filter on the note-order read keeps the foreign
      // 99 out of this campaign's append.
      const foreignCampaignId = await createCampaign({
        uid: gm.userId,
        campaignName: "Another noted quest",
        campaignType: CampaignType.Coop,
      });
      await addNote({ campaignId, order: 5 });
      await addNote({ campaignId: foreignCampaignId, order: 99 });

      async function noteOrdersFor(
        targetCampaignId: string
      ): Promise<number[]> {
        const { data, error } = await getSupabaseClient()
          .from(CAMPAIGN_NOTES_TABLE)
          .select("sort_order")
          .eq("campaign_id", targetCampaignId)
          .order("sort_order", { ascending: true });
        expect(error).toBeNull();
        return ((data ?? []) as Array<{ sort_order: number }>).map(
          (row) => row.sort_order
        );
      }
      const ownOrdersBefore = await noteOrdersFor(campaignId);
      const foreignOrdersBefore = await noteOrdersFor(foreignCampaignId);
      expect(Math.max(...ownOrdersBefore)).toBe(5);
      expect(Math.max(...foreignOrdersBefore)).toBe(99);

      // A pending note proposal on this campaign's reply — exactly
      // what the server saves — with no body, so no note document
      // session is needed to apply it.
      const conversationId = await createConversation({ campaignId });
      const replyId = await addAssistantMessage({
        conversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
      const { data: inserted, error: insertError } = await getSupabaseClient()
        .from(ASSISTANT_PROPOSALS_TABLE)
        .insert({
          message_id: replyId,
          kind: "note",
          proposal: { kind: "note", name: "Lantern plan" },
          state: "pending",
        })
        .select("*")
        .single();
      expect(insertError).toBeNull();

      await applyAssistantProposal({
        campaignId,
        proposal: proposalRowToDocument(
          inserted as AssistantProposalRow
        ),
      });

      // The new note appends one past this campaign's highest order
      // (5 -> 6), not the foreign campaign's (99 -> 100), and the
      // foreign campaign gained no note.
      const { data: added, error: addedError } = await getSupabaseClient()
        .from(CAMPAIGN_NOTES_TABLE)
        .select("sort_order,title")
        .eq("campaign_id", campaignId)
        .eq("title", "Lantern plan");
      expect(addedError).toBeNull();
      expect(added ?? []).toEqual([
        { sort_order: 6, title: "Lantern plan" },
      ]);
      expect(await noteOrdersFor(foreignCampaignId)).toEqual(
        foreignOrdersBefore
      );
      await signOut();
    }
  );
});
