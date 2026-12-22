import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createBuilderConversation } from "api-calls/builder/createBuilderConversation";
import { listBuilderConversations } from "api-calls/builder/listBuilderConversations";
import { fetchBuilderConversation } from "api-calls/builder/fetchBuilderConversation";
import { saveBuilderProposalState } from "api-calls/builder/saveBuilderProposalState";
import {
  fetchBuilderSettings,
  saveBuilderSettings,
} from "api-calls/builder/builderSettings";
import {
  BUILDER_CONVERSATIONS_TABLE,
  BUILDER_MESSAGES_TABLE,
  BUILDER_SETTINGS_TABLE,
} from "api-calls/builder/_getRef";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

// The builder client calls go through the data-layer singleton, so the
// live tests sign that client in as the person acting, as the app's
// signed-in client would.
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

describe.skipIf(!config)("builder conversations data layer end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let rowIds: string[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    if (rowIds.length > 0) {
      await adminClient(cfg).from("rulesets").delete().in("id", rowIds);
      rowIds = [];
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

  async function createUserRuleset(creator: LivePerson): Promise<string> {
    const { data, error } = await creator.client
      .from("rulesets")
      .insert({
        name: "My Ruleset",
        creator: creator.userId,
        source: "user",
        content: { _id: "mine", type: "ruleset" },
        settings: {},
      })
      .select("id")
      .single();
    if (error) throw error;
    rowIds.push(data.id);
    return data.id;
  }

  async function insertMessage(
    person: LivePerson,
    conversationId: string,
    row: {
      role: string;
      content: string;
      proposal?: unknown;
      proposal_state?: string;
    }
  ) {
    const { data, error } = await person.client
      .from(BUILDER_MESSAGES_TABLE)
      .insert({ conversation_id: conversationId, ...row })
      .select("*")
      .single();
    expect(error).toBeNull();
    return data;
  }

  async function readMessagesAs(
    person: LivePerson,
    conversationId: string
  ): Promise<Array<Record<string, unknown>>> {
    const { data, error } = await person.client
      .from(BUILDER_MESSAGES_TABLE)
      .select("*")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []) as Array<Record<string, unknown>>;
  }

  it("lets the ruleset's creator create a conversation and read it back with its messages", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const rulesetId = await createUserRuleset(creator);

    await signInAs(creator);
    await expect(fetchBuilderSettings()).resolves.toBeNull();

    const conversationId = await createBuilderConversation({
      rulesetId,
      title: "Moves",
    });

    await expect(
      listBuilderConversations({ rulesetId })
    ).resolves.toMatchObject([
      {
        id: conversationId,
        rulesetId,
        ownerId: creator.userId,
        title: "Moves",
      },
    ]);

    const question = await insertMessage(creator, conversationId, {
      role: "user",
      content: "Add a move.",
    });
    const reply = await insertMessage(creator, conversationId, {
      role: "assistant",
      content: "Here is a move.",
      proposal: { change: "add-move" },
      proposal_state: "pending",
    });

    const read = await fetchBuilderConversation({ conversationId });
    expect(read?.conversation).toMatchObject({
      id: conversationId,
      rulesetId,
      ownerId: creator.userId,
      title: "Moves",
    });
    expect(
      read?.messages.map((message) => ({
        id: message.id,
        conversationId: message.conversationId,
        role: message.role,
        content: message.content,
        stoppedPartway: message.stoppedPartway,
        proposal: message.proposal,
        proposalState: message.proposalState,
      }))
    ).toEqual([
      {
        id: question.id,
        conversationId,
        role: "user",
        content: "Add a move.",
        stoppedPartway: false,
        proposal: null,
        proposalState: null,
      },
      {
        id: reply.id,
        conversationId,
        role: "assistant",
        content: "Here is a move.",
        stoppedPartway: false,
        proposal: { change: "add-move" },
        proposalState: "pending",
      },
    ]);

    await saveBuilderSettings({ model: "test-model" });
    await expect(fetchBuilderSettings()).resolves.toMatchObject({
      model: "test-model",
    });

    // Another user's settings row is their own: saving theirs leaves the
    // creator's pick alone.
    await signOut();
    await signInAs(other);
    await expect(fetchBuilderSettings()).resolves.toBeNull();
    await saveBuilderSettings({ model: "other-model" });

    await signOut();
    await signInAs(creator);
    await expect(fetchBuilderSettings()).resolves.toMatchObject({
      model: "test-model",
    });
  });

  it("lets another signed-in user read none of it and write none of it", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const rulesetId = await createUserRuleset(creator);

    await signInAs(creator);
    const conversationId = await createBuilderConversation({
      rulesetId,
      title: "Moves",
    });
    const reply = await insertMessage(creator, conversationId, {
      role: "assistant",
      content: "Here is a move.",
      proposal: { change: "add-move" },
      proposal_state: "pending",
    });
    await saveBuilderSettings({ model: "test-model" });
    await signOut();

    // Through the client calls, the other user sees nothing and the
    // create is refused by the access rules.
    await signInAs(other);
    await expect(
      listBuilderConversations({ rulesetId })
    ).resolves.toEqual([]);
    await expect(
      fetchBuilderConversation({ conversationId })
    ).resolves.toBeNull();
    await expect(
      createBuilderConversation({ rulesetId })
    ).rejects.toMatchObject({ code: "42501" });

    // Direct reads return no rows.
    const conversations = await other.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .select("*")
      .eq("ruleset_id", rulesetId);
    expect(conversations.error).toBeNull();
    expect(conversations.data).toEqual([]);
    expect(await readMessagesAs(other, conversationId)).toEqual([]);

    // Direct writes are refused or match nothing, and change nothing.
    const createAttempt = await other.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .insert({
        ruleset_id: rulesetId,
        owner_id: other.userId,
        title: "Not mine",
      });
    expect(createAttempt.error?.code).toBe("42501");

    const messageAttempt = await other.client
      .from(BUILDER_MESSAGES_TABLE)
      .insert({
        conversation_id: conversationId,
        role: "user",
        content: "Hello?",
      });
    expect(messageAttempt.error?.code).toBe("42501");

    const stateAttempt = await other.client
      .from(BUILDER_MESSAGES_TABLE)
      .update({ proposal_state: "dismissed" })
      .eq("id", reply.id)
      .select("id");
    expect(stateAttempt.error).toBeNull();
    expect(stateAttempt.data).toEqual([]);

    const renameAttempt = await other.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .update({ title: "Taken over" })
      .eq("id", conversationId)
      .select("id");
    expect(renameAttempt.data).toEqual([]);

    const deleteAttempt = await other.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .delete()
      .eq("id", conversationId)
      .select("id");
    expect(deleteAttempt.data).toEqual([]);

    // The creator's settings row is not the other user's to read or forge.
    const settingsRead = await other.client
      .from(BUILDER_SETTINGS_TABLE)
      .select("*")
      .eq("user_id", creator.userId);
    expect(settingsRead.error).toBeNull();
    expect(settingsRead.data).toEqual([]);
    const settingsAttempt = await other.client
      .from(BUILDER_SETTINGS_TABLE)
      .insert({ user_id: creator.userId, model: "forged-model" });
    expect(settingsAttempt.error?.code).toBe("42501");

    // The creator's rows are untouched.
    await signOut();
    await signInAs(creator);
    await expect(fetchBuilderSettings()).resolves.toMatchObject({
      model: "test-model",
    });
    const read = await fetchBuilderConversation({ conversationId });
    expect(read?.conversation).toMatchObject({ title: "Moves" });
    expect(read?.messages).toMatchObject([
      { id: reply.id, content: "Here is a move.", proposalState: "pending" },
    ]);
  });

  it("only moves a proposal from pending to applied or dismissed, never back", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const rulesetId = await createUserRuleset(creator);

    await signInAs(creator);
    const conversationId = await createBuilderConversation({ rulesetId });
    const reply = await insertMessage(creator, conversationId, {
      role: "assistant",
      content: "Here is a move.",
      proposal: { change: "add-move" },
      proposal_state: "pending",
    });

    // Pending -> applied lands through the client call...
    await saveBuilderProposalState({ messageId: reply.id, state: "applied" });
    expect(
      (await readMessagesAs(creator, conversationId))[0]?.proposal_state
    ).toBe("applied");

    // ...and applied never moves again: not back to pending, not across
    // to dismissed, by the client call or by a direct update.
    await expect(
      saveBuilderProposalState({ messageId: reply.id, state: "dismissed" })
    ).rejects.toMatchObject({ code: "23514" });
    for (const target of ["pending", "dismissed"]) {
      const attempt = await creator.client
        .from(BUILDER_MESSAGES_TABLE)
        .update({ proposal_state: target })
        .eq("id", reply.id);
      expect(attempt.error?.code).toBe("23514");
    }
    expect(
      (await readMessagesAs(creator, conversationId))[0]?.proposal_state
    ).toBe("applied");

    // Pending -> dismissed lands, and is terminal too.
    const second = await insertMessage(creator, conversationId, {
      role: "assistant",
      content: "And another.",
      proposal: { change: "add-stat" },
      proposal_state: "pending",
    });
    await saveBuilderProposalState({
      messageId: second.id,
      state: "dismissed",
    });
    const backToPending = await creator.client
      .from(BUILDER_MESSAGES_TABLE)
      .update({ proposal_state: "pending" })
      .eq("id", second.id);
    expect(backToPending.error?.code).toBe("23514");

    // The server may insert a proposal already invalid (decision #330),
    // and an invalid proposal moves nowhere.
    const invalid = await insertMessage(creator, conversationId, {
      role: "assistant",
      content: "That change did not check out.",
      proposal: { change: "add-move", problem: "no such category" },
      proposal_state: "invalid",
    });
    const invalidToApplied = await creator.client
      .from(BUILDER_MESSAGES_TABLE)
      .update({ proposal_state: "applied" })
      .eq("id", invalid.id);
    expect(invalidToApplied.error?.code).toBe("23514");

    // An outcome is not an insert: applied/dismissed are reached by a
    // move from pending, never by inserting already-decided.
    for (const outcome of ["applied", "dismissed"]) {
      const attempt = await creator.client
        .from(BUILDER_MESSAGES_TABLE)
        .insert({
          conversation_id: conversationId,
          role: "assistant",
          content: "Already decided.",
          proposal: { change: "add-move" },
          proposal_state: outcome,
        });
      expect(attempt.error?.code).toBe("23514");
    }
  });
});
