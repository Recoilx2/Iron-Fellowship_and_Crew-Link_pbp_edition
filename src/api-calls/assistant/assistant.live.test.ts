import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { updateCampaignGM } from "api-calls/campaign/updateCampaignGM";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import {
  ASSISTANT_CONVERSATIONS_TABLE,
  ASSISTANT_MESSAGES_TABLE,
  ASSISTANT_SETTINGS_TABLE,
} from "api-calls/assistant/_getRef";
import { createConversation } from "api-calls/assistant/createConversation";
import { renameConversation } from "api-calls/assistant/renameConversation";
import { deleteConversation } from "api-calls/assistant/deleteConversation";
import { addAssistantMessage } from "api-calls/assistant/addAssistantMessage";
import { saveProposalState } from "api-calls/assistant/saveProposalState";
import {
  fetchAssistantSettings,
  saveAssistantSettings,
} from "api-calls/assistant/assistantSettings";
import { listenToConversations } from "api-calls/assistant/listenToConversations";
import { listenToMessages } from "api-calls/assistant/listenToMessages";
import type { AssistantConversationWithId } from "api-calls/assistant/_assistant.type";
import type { AssistantMessageWithId } from "api-calls/assistant/_assistant.type";
import {
  adminClient,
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

describe.skipIf(!config)("gm assistant data layer end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  const unsubscribes: Array<() => void> = [];

  afterEach(async () => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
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
      campaignName: "Assisted quest",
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

  async function readRowsAs(
    person: LivePerson,
    table: string,
    column: string,
    value: string
  ) {
    const { data, error } = await person.client
      .from(table)
      .select("*")
      .eq(column, value);
    expect(error).toBeNull();
    return (data ?? []) as Array<Record<string, unknown>>;
  }

  it("lets the owning GM manage conversations, messages and settings", { timeout: 120000 }, async () => {
    const { gm, campaignId } = await setUpCampaign();
    await signInAs(gm);

    // No settings until the GM saves a choice.
    await expect(
      fetchAssistantSettings({ campaignId })
    ).resolves.toBeNull();

    const conversationId = await createConversation({
      campaignId,
      title: "Story planning",
    });
    const questionId = await addAssistantMessage({
      conversationId,
      role: "user",
      content: "What happens next?",
    });
    const replyId = await addAssistantMessage({
      conversationId,
      role: "assistant",
      content: "The storm breaks.",
    });
    expect(questionId).not.toBe(replyId);

    await renameConversation({
      conversationId,
      title: "Revised plan",
    });

    await saveAssistantSettings({
      campaignId,
      model: "test-model",
      context: {
        includeOutline: true,
        lore: [],
        npcs: [],
        locations: [],
        notes: [],
        channels: [{ id: "channel-1", postCount: 5 }],
      },
      approvalMode: "explicit",
      visionModel: null,
    });
    await expect(
      fetchAssistantSettings({ campaignId })
    ).resolves.toMatchObject({ model: "test-model" });

    // The conversation list streams the GM's own conversation.
    const seen: AssistantConversationWithId[][] = [];
    let loaded = false;
    unsubscribes.push(
      listenToConversations(
        campaignId,
        {
          onConversations: (conversations) => seen.push(conversations),
          onLoaded: () => {
            loaded = true;
          },
        },
        (error) => {
          throw error;
        }
      )
    );
    await waitFor(() =>
      loaded && seen.length >= 1 &&
      seen.at(-1)?.some((c) => c.id === conversationId)
        ? seen
        : null
    );
    expect(seen.at(-1)?.find((c) => c.id === conversationId)).toMatchObject({
      campaignId,
      ownerId: gm.userId,
      title: "Revised plan",
    });

    // The messages stream both turns oldest first.
    const heard: AssistantMessageWithId[][] = [];
    let messagesLoaded = false;
    unsubscribes.push(
      listenToMessages(
        conversationId,
        {
          onMessages: (messages) => heard.push(messages),
          onLoaded: () => {
            messagesLoaded = true;
          },
        },
        (error) => {
          throw error;
        }
      )
    );
    await waitFor(() =>
      messagesLoaded && heard.length >= 1 && heard.at(-1)?.length === 2
        ? heard
        : null
    );
    expect(heard.at(-1)?.map((m) => m.content)).toEqual([
      "What happens next?",
      "The storm breaks.",
    ]);

    // Deleting the conversation removes its messages too.
    await deleteConversation({ conversationId });
    await waitFor(async () =>
      (await readRowsAs(gm, ASSISTANT_CONVERSATIONS_TABLE, "id", conversationId)).length === 0
        ? true
        : null
    );
    expect(
      await readRowsAs(gm, ASSISTANT_MESSAGES_TABLE, "conversation_id", conversationId)
    ).toEqual([]);
  });

  it("gives a co-GM only their own rows, and a player and an outsider nothing", { timeout: 120000 }, async () => {
    const { gm, coGm, player, outsider, campaignId } = await setUpCampaign();
    await signInAs(gm);
    const conversationId = await createConversation({
      campaignId,
      title: "Private thinking",
    });
    await addAssistantMessage({
      conversationId,
      role: "user",
      content: "Secret plans",
    });
    await saveAssistantSettings({
      campaignId,
      model: "gm-model",
      context: {
        includeOutline: false,
        lore: [],
        npcs: [],
        locations: [],
        notes: [],
        channels: [],
      },
      approvalMode: "explicit",
      visionModel: null,
    });
    await signOut();

    // The co-GM starts with none of the owner's rows, but may keep their
    // own beside them: each GM instance is all in itself (human decision
    // on #7). Their own conversation, messages and settings read back,
    // while the owner's stay invisible and untouchable.
    expect(
      await readRowsAs(coGm, ASSISTANT_CONVERSATIONS_TABLE, "campaign_id", campaignId)
    ).toEqual([]);
    const ownConversation = await coGm.client
      .from(ASSISTANT_CONVERSATIONS_TABLE)
      .insert({
        id: crypto.randomUUID(),
        campaign_id: campaignId,
        owner_id: coGm.userId,
        title: "Co-GM thinking",
      });
    expect(ownConversation.error).toBeNull();
    const ownConversations = (await readRowsAs(
      coGm,
      ASSISTANT_CONVERSATIONS_TABLE,
      "campaign_id",
      campaignId
    )) as Array<{ id: string }>;
    expect(
      ownConversations.some((row) => row.id === conversationId)
    ).toBe(false);
    expect(
      await readRowsAs(coGm, ASSISTANT_MESSAGES_TABLE, "conversation_id", conversationId)
    ).toEqual([]);
    const ownMessage = await coGm.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .insert({
        id: crypto.randomUUID(),
        conversation_id: ownConversations[0]?.id,
        role: "user",
        content: "My own plans",
      });
    expect(ownMessage.error).toBeNull();
    expect(
      await readRowsAs(coGm, ASSISTANT_SETTINGS_TABLE, "campaign_id", campaignId)
    ).toEqual([]);
    const ownSettings = await coGm.client.from(ASSISTANT_SETTINGS_TABLE).upsert({
      campaign_id: campaignId,
      gm_id: coGm.userId,
      model: "co-gm-model",
      context: {},
    });
    expect(ownSettings.error).toBeNull();
    const coSettings = await readRowsAs(
      coGm,
      ASSISTANT_SETTINGS_TABLE,
      "campaign_id",
      campaignId
    );
    expect(coSettings).toHaveLength(1);
    expect(coSettings[0]).toMatchObject({ model: "co-gm-model" });

    // Nothing of the owner's yields: messaging into their conversation is
    // refused, and renaming or deleting it matches no row.
    const messaged = await coGm.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .insert({
        id: crypto.randomUUID(),
        conversation_id: conversationId,
        role: "user",
        content: "Sneaky",
      });
    expect(messaged.error).not.toBeNull();
    const renamed = await coGm.client
      .from(ASSISTANT_CONVERSATIONS_TABLE)
      .update({ title: "Sneaky" })
      .eq("id", conversationId)
      .select("id");
    expect(renamed.error).toBeNull();
    expect(renamed.data ?? []).toEqual([]);
    const deleted = await coGm.client
      .from(ASSISTANT_CONVERSATIONS_TABLE)
      .delete()
      .eq("id", conversationId)
      .select("id");
    expect(deleted.error).toBeNull();
    expect(deleted.data ?? []).toEqual([]);

    for (const person of [player, outsider]) {
      // Reads: no conversations, messages or settings leak.
      expect(
        await readRowsAs(person, ASSISTANT_CONVERSATIONS_TABLE, "campaign_id", campaignId)
      ).toEqual([]);
      expect(
        await readRowsAs(person, ASSISTANT_MESSAGES_TABLE, "conversation_id", conversationId)
      ).toEqual([]);
      expect(
        await readRowsAs(person, ASSISTANT_SETTINGS_TABLE, "campaign_id", campaignId)
      ).toEqual([]);

      // Writes: creating a conversation or a message is refused, and
      // renaming or deleting someone else's conversation matches nothing.
      const created = await person.client
        .from(ASSISTANT_CONVERSATIONS_TABLE)
        .insert({
          id: crypto.randomUUID(),
          campaign_id: campaignId,
          owner_id: person.userId,
          title: "Sneaky",
        });
      expect(created.error).not.toBeNull();
      const playerMessaged = await person.client
        .from(ASSISTANT_MESSAGES_TABLE)
        .insert({
          id: crypto.randomUUID(),
          conversation_id: conversationId,
          role: "user",
          content: "Sneaky",
        });
      expect(playerMessaged.error).not.toBeNull();
      const saved = await person.client.from(ASSISTANT_SETTINGS_TABLE).upsert({
        campaign_id: campaignId,
        gm_id: person.userId,
        model: "sneaky-model",
        context: {},
      });
      expect(saved.error).not.toBeNull();
      const playerRenamed = await person.client
        .from(ASSISTANT_CONVERSATIONS_TABLE)
        .update({ title: "Sneaky" })
        .eq("id", conversationId)
        .select("id");
      expect(playerRenamed.error).toBeNull();
      expect(playerRenamed.data ?? []).toEqual([]);
      const playerDeleted = await person.client
        .from(ASSISTANT_CONVERSATIONS_TABLE)
        .delete()
        .eq("id", conversationId)
        .select("id");
      expect(playerDeleted.error).toBeNull();
      expect(playerDeleted.data ?? []).toEqual([]);
    }

    // Live updates: the co-GM's subscription carries only their own
    // conversation, never the owner's.
    await signInAs(coGm);
    const seen: AssistantConversationWithId[][] = [];
    let loaded = false;
    unsubscribes.push(
      listenToConversations(
        campaignId,
        {
          onConversations: (conversations) => seen.push(conversations),
          onLoaded: () => {
            loaded = true;
          },
        },
        (error) => {
          throw error;
        }
      )
    );
    await waitFor(() =>
      loaded && seen.length >= 1 && seen.at(-1)?.length === 1 ? seen : null
    );
    expect(seen.at(-1)?.some((c) => c.id === conversationId)).toBe(false);

    const heard: AssistantMessageWithId[][] = [];
    const denied: unknown[] = [];
    let messagesLoaded = false;
    unsubscribes.push(
      listenToMessages(
        conversationId,
        {
          onMessages: (messages) => heard.push(messages),
          onLoaded: () => {
            messagesLoaded = true;
          },
        },
        (error) => {
          // A non-GM's GM-topic join is denied by policy; collect rather
          // than throw from inside the callback.
          denied.push(error);
        }
      )
    );
    await waitFor(() =>
      messagesLoaded && heard.length >= 1 ? heard : null
    );
    expect(heard.at(-1)).toEqual([]);

    // And the player's conversation subscription loads empty too.
    await signInAs(player);
    const playerSeen: AssistantConversationWithId[][] = [];
    let playerLoaded = false;
    unsubscribes.push(
      listenToConversations(
        campaignId,
        {
          onConversations: (conversations) => playerSeen.push(conversations),
          onLoaded: () => {
            playerLoaded = true;
          },
        },
        (error) => {
          denied.push(error);
        }
      )
    );
    await waitFor(() =>
      playerLoaded && playerSeen.length >= 1 ? playerSeen : null
    );
    expect(playerSeen.at(-1)).toEqual([]);
  });

  it("cuts off a GM who is demoted or removed", { timeout: 120000 }, async () => {
    const { gm, coGm, campaignId } = await setUpCampaign();

    // The co-GM works while still a GM: their own conversation reads back.
    await signInAs(coGm);
    const coConversationId = await createConversation({
      campaignId,
      title: "Co-GM thinking",
    });
    expect(
      await readRowsAs(coGm, ASSISTANT_CONVERSATIONS_TABLE, "campaign_id", campaignId)
    ).toHaveLength(1);
    await signOut();

    // Demotion to player cuts off reads and writes at once.
    await signInAs(gm);
    await updateCampaignGM({
      campaignId,
      gmId: coGm.userId,
      shouldRemove: true,
    });
    await signOut();

    await waitFor(async () =>
      (await readRowsAs(coGm, ASSISTANT_CONVERSATIONS_TABLE, "campaign_id", campaignId)).length === 0
        ? true
        : null
    );
    expect(
      await readRowsAs(coGm, ASSISTANT_MESSAGES_TABLE, "conversation_id", coConversationId)
    ).toEqual([]);
    const demoted = await coGm.client
      .from(ASSISTANT_CONVERSATIONS_TABLE)
      .insert({
        id: crypto.randomUUID(),
        campaign_id: campaignId,
        owner_id: coGm.userId,
        title: "After demotion",
      });
    expect(demoted.error).not.toBeNull();

    // Re-promoted, the co-GM works again; removal from the campaign then
    // cuts them off the same way.
    await signInAs(gm);
    await updateCampaignGM({ campaignId, gmId: coGm.userId });
    await signOut();
    await signInAs(coGm);
    const returnedId = await createConversation({
      campaignId,
      title: "Back again",
    });
    await signOut();

    await signInAs(gm);
    const removed = await gm.client
      .from("campaign_members")
      .delete()
      .eq("campaign_id", campaignId)
      .eq("user_id", coGm.userId)
      .select("user_id");
    expect(removed.error).toBeNull();
    await signOut();

    await waitFor(async () =>
      (await readRowsAs(coGm, ASSISTANT_CONVERSATIONS_TABLE, "campaign_id", campaignId)).length === 0
        ? true
        : null
    );
    expect(
      await readRowsAs(coGm, ASSISTANT_CONVERSATIONS_TABLE, "id", returnedId)
    ).toEqual([]);
    const afterRemoval = await coGm.client
      .from(ASSISTANT_CONVERSATIONS_TABLE)
      .insert({
        id: crypto.randomUUID(),
        campaign_id: campaignId,
        owner_id: coGm.userId,
        title: "After removal",
      });
    expect(afterRemoval.error).not.toBeNull();

    // The owning GM keeps working throughout: a fresh conversation of
    // theirs reads back after all the demote/remove churn.
    await signInAs(gm);
    const gmConversationId = await createConversation({
      campaignId,
      title: "Owner thinking",
    });
    expect(
      await readRowsAs(gm, ASSISTANT_CONVERSATIONS_TABLE, "id", gmConversationId)
    ).toHaveLength(1);
    await signOut();
  });

  // Ticket #148: the GM's outcome for an outline proposal is saved on the
  // reply that carried it, under the same owner-GM-only rules as the reply.
  it("lets only the owning GM set a reply's proposal state", { timeout: 120000 }, async () => {
    const { gm, coGm, player, outsider, campaignId } = await setUpCampaign();
    await signInAs(gm);
    const conversationId = await createConversation({ campaignId });
    const replyId = await addAssistantMessage({
      conversationId,
      role: "assistant",
      content: "A proposal.",
    });
    const questionId = await addAssistantMessage({
      conversationId,
      role: "user",
      content: "A question.",
    });

    await saveProposalState({
      messageId: replyId,
      state: "dismissed",
      appliedVersionId: null,
    });
    const stateOf = async (id: string) => {
      const { data, error } = await gm.client
        .from(ASSISTANT_MESSAGES_TABLE)
        .select("proposal_state,applied_version_id")
        .eq("id", id);
      expect(error).toBeNull();
      return data?.[0];
    };
    expect(await stateOf(replyId)).toEqual({
      proposal_state: "dismissed",
      applied_version_id: null,
    });
    await saveProposalState({
      messageId: replyId,
      state: null,
      appliedVersionId: null,
    });
    expect(await stateOf(replyId)).toEqual({
      proposal_state: null,
      applied_version_id: null,
    });
    await saveProposalState({
      messageId: replyId,
      state: "applied",
      appliedVersionId: null,
    });

    // Only an assistant reply carries a proposal state, and only an applied
    // one a version.
    const onQuestion = await gm.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .update({ proposal_state: "dismissed" })
      .eq("id", questionId)
      .select("id");
    expect(onQuestion.error).not.toBeNull();
    const versionOnDismissed = await gm.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .update({
        proposal_state: "dismissed",
        applied_version_id: crypto.randomUUID(),
      })
      .eq("id", replyId)
      .select("id");
    expect(versionOnDismissed.error).not.toBeNull();
    await signOut();

    for (const person of [coGm, player, outsider]) {
      await signInAs(person);
      await expect(
        saveProposalState({
          messageId: replyId,
          state: "dismissed",
          appliedVersionId: null,
        })
      ).rejects.toBeTruthy();
      await signOut();
    }

    // The refused writes changed nothing.
    await signInAs(gm);
    expect(await stateOf(replyId)).toEqual({
      proposal_state: "applied",
      applied_version_id: null,
    });
    await signOut();
  });

  it("keeps GM-only conversation ids from players and converges on demotion", { timeout: 120000 }, async () => {
    const { gm, player, campaignId } = await setUpCampaign();
    const gmSeen: Array<Array<{ id: string }>> = [];
    const playerSeen: Array<Array<{ id: string }>> = [];
    const listen = (seen: Array<Array<{ id: string }>>) =>
      listenToConversations(
        campaignId,
        {
          onConversations: (rows) =>
            seen.push(rows.map((row) => ({ id: row.id }))),
          onLoaded: () => {},
        },
        () => {}
      );

    await signInAs(gm);
    const conversationId = await createConversation({
      campaignId,
      title: "Private planning",
    });
    unsubscribes.push(listen(gmSeen));
    await waitFor(() =>
      gmSeen.at(-1)?.some((row) => row.id === conversationId) ? gmSeen : null
    );
    await signOut();

    // A player's REST read is empty and their join to campaign-gm:assistant
    // is denied, so not even the conversation id reaches them live.
    await signInAs(player);
    unsubscribes.push(listen(playerSeen));
    await waitFor(() => (playerSeen.length > 0 ? playerSeen : null));
    expect(playerSeen.at(-1)).toEqual([]);
    expect(
      playerSeen.some((snapshot) =>
        snapshot.some((row) => row.id === conversationId)
      )
    ).toBe(false);
    await signOut();

    // Losing the GM role publishes a refresh on campaign-gm:assistant;
    // the open listener re-reads through RLS well before the 10 s tick.
    await signInAs(gm);
    const started = Date.now();
    const demoted = await adminClient(cfg)
      .from("campaign_members")
      .update({ role: "player" })
      .eq("campaign_id", campaignId)
      .eq("user_id", gm.userId);
    expect(demoted.error).toBeNull();
    await waitFor(() => (gmSeen.at(-1)?.length === 0 ? gmSeen : null), 6000);
    expect(Date.now() - started).toBeLessThan(10_000);
    await signOut();
  });
});
