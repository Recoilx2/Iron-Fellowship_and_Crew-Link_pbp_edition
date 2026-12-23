/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";

import { applyPlaysetProposal } from "api-calls/builder/applyPlaysetProposal";
import { saveBuilderProposalEdit } from "api-calls/builder/saveBuilderProposalEdit";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Saving a creator's edited version of a playset proposal (#381):
// the singleton client is signed in as the person acting, as in the
// app, and every outcome is read back with the service key. The
// creator can save an edit on a pending proposal beside its
// original; another user cannot save one at all; and an edit cannot
// be saved once the proposal is applied.
describe.skipIf(!config)("saving an edited playset proposal (#381)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpPeople() {
    const creator = await createPerson(cfg, "creator");
    const other = await createPerson(cfg, "other");
    people.push(creator, other);
    return { creator, other };
  }

  /** A pending proposal message on a playset conversation owned by its creator. */
  async function insertProposal(
    creator: LivePerson,
    playsetId: string,
    proposal: Record<string, unknown>
  ): Promise<string> {
    const { data: conversation, error: conversationError } =
      await creator.client
        .from("builder_conversations")
        .insert({
          playset_id: playsetId,
          owner_id: creator.userId,
          title: "A new playset",
        })
        .select("id")
        .single();
    if (conversationError) throw conversationError;
    const { data: message, error: messageError } = await creator.client
      .from("builder_messages")
      .insert({
        conversation_id: conversation.id,
        role: "assistant",
        content: "Here is a proposal.",
        proposal: { change: proposal },
        proposal_state: "pending",
      })
      .select("id")
      .single();
    if (messageError) throw messageError;
    return message.id as string;
  }

  async function readMessage(messageId: string): Promise<{
    proposal: unknown;
    proposal_state: string;
    edited_proposal: unknown;
  }> {
    const { data, error } = await adminClient(cfg)
      .from("builder_messages")
      .select("proposal,proposal_state,edited_proposal")
      .eq("id", messageId)
      .single();
    if (error) throw error;
    return data as {
      proposal: unknown;
      proposal_state: string;
      edited_proposal: unknown;
    };
  }

  async function expectSaveRefusal(
    person: LivePerson,
    params: Parameters<typeof saveBuilderProposalEdit>[0],
    message: RegExp
  ): Promise<void> {
    await signSingletonInAs(person);
    let caught: unknown;
    try {
      await saveBuilderProposalEdit(params);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeTruthy();
    expect((caught as { message?: unknown }).message).toMatch(message);
  }

  const npcItem = {
    kind: "npc" as const,
    name: "Miri Tidewalker",
    voice: "Low and quick",
  };
  const editedNpc = {
    kind: "npc" as const,
    name: "Miri of the Tide Gate",
    voice: "Low and quick",
  };

  it("the conversation's creator can save an edited version on a pending proposal, beside the original", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Edited Proposals Playset",
      playsetIds
    );
    const messageId = await insertProposal(creator, playsetId, npcItem);

    await signSingletonInAs(creator);
    await saveBuilderProposalEdit({
      messageId,
      editedProposal: editedNpc,
    });

    const saved = await readMessage(messageId);
    expect(saved.edited_proposal).toEqual(editedNpc);
    expect(saved.proposal).toEqual({ change: npcItem });
    expect(saved.proposal_state).toBe("pending");
  });

  it("another user cannot save an edited version on someone else's pending proposal", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Edited Proposals Playset",
      playsetIds
    );
    const messageId = await insertProposal(creator, playsetId, npcItem);

    await expectSaveRefusal(
      other,
      { messageId, editedProposal: editedNpc },
      /not found/i
    );

    const saved = await readMessage(messageId);
    expect(saved.edited_proposal).toBeNull();
    expect(saved.proposal_state).toBe("pending");
  });

  it("an edited version cannot be saved on an applied proposal", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Edited Proposals Playset",
      playsetIds
    );
    const messageId = await insertProposal(creator, playsetId, npcItem);

    await signSingletonInAs(creator);
    await saveBuilderProposalEdit({
      messageId,
      editedProposal: editedNpc,
    });
    await applyPlaysetProposal({
      proposalMessageId: messageId,
      item: editedNpc,
    });
    expect((await readMessage(messageId)).proposal_state).toBe("applied");

    await expectSaveRefusal(
      creator,
      {
        messageId,
        editedProposal: { ...editedNpc, name: "Too Late" },
      },
      /can only be saved while its proposal is pending/i
    );

    const saved = await readMessage(messageId);
    expect(saved.edited_proposal).toEqual(editedNpc);
    expect(saved.proposal_state).toBe("applied");
  });
});
