import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createBuilderConversation } from "api-calls/builder/createBuilderConversation";
import { listBuilderConversations } from "api-calls/builder/listBuilderConversations";
import { fetchBuilderConversation } from "api-calls/builder/fetchBuilderConversation";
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

describe.skipIf(!config)("builder conversations for a playset end to end (#487)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let rulesetIds: string[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    if (rulesetIds.length > 0) {
      await adminClient(cfg).from("rulesets").delete().in("id", rulesetIds);
      rulesetIds = [];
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

  async function createPlayset(creator: LivePerson): Promise<string> {
    const { data, error } = await creator.client
      .from("playsets")
      .insert({ name: "Sunken Vale", creator: creator.userId })
      .select("id")
      .single();
    if (error) throw error;
    playsetIds.push(data.id);
    return data.id;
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
    rulesetIds.push(data.id);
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

  it("lets the playset's creator create a conversation and read it back with its messages", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await createPlayset(creator);

    await signInAs(creator);
    const conversationId = await createBuilderConversation({
      playsetId,
      title: "Locations",
    });

    await expect(
      listBuilderConversations({ playsetId })
    ).resolves.toMatchObject([
      {
        id: conversationId,
        rulesetId: null,
        playsetId,
        ownerId: creator.userId,
        title: "Locations",
      },
    ]);

    const question = await insertMessage(creator, conversationId, {
      role: "user",
      content: "Add a location.",
    });
    const reply = await insertMessage(creator, conversationId, {
      role: "assistant",
      content: "Here is a location.",
      proposal: { change: "add-location" },
      proposal_state: "pending",
    });

    const read = await fetchBuilderConversation({ conversationId });
    expect(read?.conversation).toMatchObject({
      id: conversationId,
      rulesetId: null,
      playsetId,
      ownerId: creator.userId,
      title: "Locations",
    });
    expect(
      read?.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        proposal: message.proposal,
        proposalState: message.proposalState,
      }))
    ).toEqual([
      {
        id: question.id,
        role: "user",
        content: "Add a location.",
        proposal: null,
        proposalState: null,
      },
      {
        id: reply.id,
        role: "assistant",
        content: "Here is a location.",
        proposal: { change: "add-location" },
        proposalState: "pending",
      },
    ]);

    // The model pick saved for this playset reads back for it, and
    // not for a ruleset target.
    await saveBuilderSettings({
      model: "playset-model",
      target: { playsetId },
    });
    await expect(fetchBuilderSettings({ playsetId })).resolves.toMatchObject({
      model: "playset-model",
    });
    await expect(
      fetchBuilderSettings({ rulesetId: "another-ruleset" })
    ).resolves.toBeNull();
  });

  it("lets another signed-in user read none of a playset's builder conversations and create none", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const playsetId = await createPlayset(creator);

    await signInAs(creator);
    const conversationId = await createBuilderConversation({
      playsetId,
      title: "Locations",
    });
    await insertMessage(creator, conversationId, {
      role: "assistant",
      content: "Here is a location.",
      proposal: { change: "add-location" },
      proposal_state: "pending",
    });
    await signOut();

    await signInAs(other);
    await expect(
      listBuilderConversations({ playsetId })
    ).resolves.toEqual([]);
    await expect(
      fetchBuilderConversation({ conversationId })
    ).resolves.toBeNull();
    await expect(
      createBuilderConversation({ playsetId })
    ).rejects.toBeTruthy();

    const conversations = await other.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .select("*")
      .eq("playset_id", playsetId);
    expect(conversations.error).toBeNull();
    expect(conversations.data).toEqual([]);

    const messages = await other.client
      .from(BUILDER_MESSAGES_TABLE)
      .select("*")
      .eq("conversation_id", conversationId);
    expect(messages.error).toBeNull();
    expect(messages.data).toEqual([]);

    const createAttempt = await other.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .insert({
        playset_id: playsetId,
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
    expect(messageAttempt.error).toBeTruthy();

    // The creator's rows are untouched.
    await signOut();
    await signInAs(creator);
    const read = await fetchBuilderConversation({ conversationId });
    expect(read?.conversation).toMatchObject({ title: "Locations" });
    expect(read?.messages).toMatchObject([
      { content: "Here is a location.", proposalState: "pending" },
    ]);
  });

  it("refuses a conversation naming both targets or neither, and settings naming both", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await createPlayset(creator);
    const rulesetId = await createUserRuleset(creator);

    // Both targets: the creator passes the access rules for either,
    // so the exactly-one-target check is what refuses it.
    const both = await creator.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .insert({
        ruleset_id: rulesetId,
        playset_id: playsetId,
        owner_id: creator.userId,
        title: "Both",
      });
    expect(both.error?.code).toBe("23514");

    // Neither target is refused too.
    const neither = await creator.client
      .from(BUILDER_CONVERSATIONS_TABLE)
      .insert({ owner_id: creator.userId, title: "Neither" });
    expect(neither.error).toBeTruthy();

    // A settings row naming both targets is refused the same way.
    const settingsBoth = await creator.client
      .from(BUILDER_SETTINGS_TABLE)
      .insert({
        user_id: creator.userId,
        ruleset_id: rulesetId,
        playset_id: playsetId,
        model: "both-model",
      });
    expect(settingsBoth.error?.code).toBe("23514");

    // Nothing was created by the refused writes.
    await signInAs(creator);
    await expect(listBuilderConversations({ playsetId })).resolves.toEqual(
      []
    );
    await expect(listBuilderConversations({ rulesetId })).resolves.toEqual(
      []
    );

    // Deleting the named playset clears the settings naming instead
    // of deleting the user's only settings row: the pick survives,
    // naming no target.
    await saveBuilderSettings({
      model: "surviving-model",
      target: { playsetId },
    });
    await adminClient(cfg).from("playsets").delete().eq("id", playsetId);
    await expect(fetchBuilderSettings()).resolves.toMatchObject({
      model: "surviving-model",
    });
  });
});
