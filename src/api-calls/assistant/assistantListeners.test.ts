import { afterEach, describe, expect, it, vi } from "vitest";

import { listenToConversations } from "api-calls/assistant/listenToConversations";
import { listenToMessages } from "api-calls/assistant/listenToMessages";
import { listenToCampaignProposals } from "api-calls/assistant/assistantProposals";
import type {
  AssistantConversationRow,
  AssistantMessageRow,
} from "api-calls/assistant/_getRef";
import type { AssistantProposalRow } from "api-calls/assistant/assistantProposals";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

const mockedClient = vi.mocked(getSupabaseClient);

// Seam under test: each listener fetches its own rows (the campaign's
// conversations, one conversation's messages) and hands documents to the
// subscriber. Row delivery stays governed by the access rules; here the
// realtime channel and the tables are stubs.
type StatusCallback = (status: string, error?: unknown) => void;

interface StubState {
  seenFrom: string[];
  seenEq: Array<{ column: string; value: string }>;
  seenIn: Array<{ column: string; values: string[] }>;
  seenChannelNames: string[];
  conversationRows: AssistantConversationRow[];
  messageRows: AssistantMessageRow[];
  proposalRows: AssistantProposalRow[];
  subscribeCbs: StatusCallback[];
  broadcastCbs: Array<(message: { event: string; payload: unknown }) => void>;
}

function setUpClient(): StubState {
  const state: StubState = {
    seenFrom: [],
    seenEq: [],
    seenIn: [],
    seenChannelNames: [],
    conversationRows: [],
    messageRows: [],
    proposalRows: [],
    subscribeCbs: [],
    broadcastCbs: [],
  };
  const channel = {
    on: (
      type: string,
      _filter: unknown,
      cb: (message: { event: string; payload: unknown }) => void
    ) => {
      if (type === "broadcast") {
        state.broadcastCbs.push(cb);
      }
      return channel;
    },
    subscribe: (cb: StatusCallback) => {
      state.subscribeCbs.push(cb);
      return channel;
    },
  };
  const query = (table: string) => ({
    select: () => ({
      in: (column: string, values: string[]) => {
        state.seenIn.push({ column, values });
        return {
          order: () =>
            Promise.resolve({
              data:
                table === "assistant_messages"
                  ? state.messageRows.map((message) => ({
                      ...message,
                      assistant_proposals: state.proposalRows.filter(
                        (proposal) => proposal.message_id === message.id
                      ),
                    }))
                  : state.messageRows,
              error: null,
            }),
        };
      },
      eq: (column: string, value: string) => {
        state.seenEq.push({ column, value });
        // Messages resolve their campaign topic through the conversation
        // row; return a thenable for that one-column lookup.
        if (table === "assistant_conversations" && column === "id") {
          return Promise.resolve({
            data: state.conversationRows.map((row) => ({
              campaign_id: row.campaign_id,
            })),
            error: null,
          }) as never;
        }
        return {
          eq: (column2: string, value2: string) => {
            state.seenEq.push({ column: column2, value: value2 });
            return Promise.resolve({ data: [], error: null });
          },
          in: (column: string, values: string[]) => {
            state.seenIn.push({ column, values });
            return {
              order: () =>
                Promise.resolve({
                  data:
                    table === "assistant_messages"
                      ? state.messageRows.map((message) => ({
                          ...message,
                          assistant_proposals: state.proposalRows.filter(
                            (proposal) => proposal.message_id === message.id
                          ),
                        }))
                      : state.messageRows,
                  error: null,
                }),
            };
          },
          order: () =>
            Promise.resolve({
              data:
                table === "assistant_conversations"
                  ? state.conversationRows
                  : state.messageRows,
              error: null,
            }),
        };
      },
    }),
  });
  mockedClient.mockReturnValue({
    channel: (name: string) => {
      state.seenChannelNames.push(name);
      return channel;
    },
    from: (table: string) => {
      state.seenFrom.push(table);
      return query(table);
    },
    removeChannel: () => Promise.resolve("ok"),
  } as never);
  return state;
}

function fireSubscribed(state: StubState) {
  for (const cb of state.subscribeCbs.splice(0)) {
    cb("SUBSCRIBED");
  }
}

function fireBroadcast(
  state: StubState,
  event: string,
  payload: unknown
): void {
  for (const cb of state.broadcastCbs) {
    cb({ event, payload });
  }
}

describe("assistant listeners", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("lists the campaign's conversations and reports them with ids", async () => {
    const client = setUpClient();
    client.conversationRows = [
      {
        id: "conversation-1",
        campaign_id: "campaign-1",
        owner_id: "gm-1",
        title: "Story planning",
        created_at: "2026-11-14T12:00:00.000Z",
        updated_at: "2026-11-14T12:00:00.000Z",
      },
    ];
    const onConversations = vi.fn();
    const onLoaded = vi.fn();
    const onError = vi.fn();
    const unsubscribe = listenToConversations(
      "campaign-1",
      { onConversations, onLoaded },
      onError
    );

    fireSubscribed(client);
    await vi.waitFor(() => {
      expect(onConversations).toHaveBeenCalled();
    });
    expect(client.seenFrom).toContain("assistant_conversations");
    expect(client.seenEq).toContainEqual({
      column: "campaign_id",
      value: "campaign-1",
    });
    expect(onConversations).toHaveBeenLastCalledWith([
      {
        id: "conversation-1",
        campaignId: "campaign-1",
        ownerId: "gm-1",
        title: "Story planning",
        createdAt: "2026-11-14T12:00:00.000Z",
        updatedAt: "2026-11-14T12:00:00.000Z",
      },
    ]);
    expect(onLoaded).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("refuses to listen without a campaign or a conversation", () => {
    const onError = vi.fn();
    listenToConversations("", { onConversations: () => {}, onLoaded: () => {} }, onError);
    expect(onError).toHaveBeenCalled();
    listenToMessages("", { onMessages: () => {}, onLoaded: () => {} }, onError);
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it("lists one conversation's messages oldest first", async () => {
    const client = setUpClient();
    client.messageRows = [
      {
        id: "message-1",
        conversation_id: "conversation-1",
        role: "user",
        content: "First",
        stopped_partway: false,
        proposal_state: null,
        applied_version_id: null,
        image_paths: [],
        model_takes_tools: null,
        created_at: "2026-11-14T12:00:00.000Z",
        updated_at: "2026-11-14T12:00:00.000Z",
      },
      {
        id: "message-2",
        conversation_id: "conversation-1",
        role: "assistant",
        content: "Second",
        stopped_partway: true,
        proposal_state: null,
        applied_version_id: null,
        image_paths: [],
        model_takes_tools: null,
        created_at: "2026-11-14T12:01:00.000Z",
        updated_at: "2026-11-14T12:01:00.000Z",
      },
    ];
    const onMessages = vi.fn();
    const onLoaded = vi.fn();
    const unsubscribe = listenToMessages(
      "conversation-1",
      { onMessages, onLoaded },
      () => {}
    );

    // The broadcast topic needs a one-row campaign lookup first; wait for
    // the channel before announcing SUBSCRIBED.
    await vi.waitFor(() => {
      expect(client.subscribeCbs.length).toBeGreaterThan(0);
    });
    fireSubscribed(client);
    await vi.waitFor(() => {
      expect(onMessages).toHaveBeenCalled();
    });
    expect(client.seenFrom).toContain("assistant_messages");
    expect(client.seenEq).toContainEqual({
      column: "conversation_id",
      value: "conversation-1",
    });
    expect(onMessages).toHaveBeenLastCalledWith([
      {
        id: "message-1",
        conversationId: "conversation-1",
        role: "user",
        content: "First",
        stoppedPartway: false,
        proposalState: null,
        appliedVersionId: null,
        imagePaths: [],
        modelTakesTools: null,
        createdAt: "2026-11-14T12:00:00.000Z",
      },
      {
        id: "message-2",
        conversationId: "conversation-1",
        role: "assistant",
        content: "Second",
        stoppedPartway: true,
        proposalState: null,
        appliedVersionId: null,
        imagePaths: [],
        modelTakesTools: null,
        createdAt: "2026-11-14T12:01:00.000Z",
      },
    ]);
    expect(onLoaded).toHaveBeenCalled();
    unsubscribe();
  });

  it("lists a campaign's proposals across all its conversations (#980)", async () => {
    const client = setUpClient();
    client.conversationRows = [
      {
        id: "conversation-1",
        campaign_id: "campaign-1",
        owner_id: "gm-1",
        title: "Looking at this one",
        created_at: "2026-11-14T12:00:00.000Z",
        updated_at: "2026-11-14T12:00:00.000Z",
      },
      {
        id: "conversation-2",
        campaign_id: "campaign-1",
        owner_id: "gm-1",
        title: "Not looking at this one",
        created_at: "2026-11-14T12:00:00.000Z",
        updated_at: "2026-11-14T12:00:00.000Z",
      },
    ];
    client.messageRows = [
      {
        id: "message-2",
        conversation_id: "conversation-2",
        role: "assistant",
        content: "Proposed 1 change",
        stopped_partway: false,
        proposal_state: null,
        applied_version_id: null,
        image_paths: [],
        model_takes_tools: null,
        created_at: "2026-11-14T12:01:00.000Z",
        updated_at: "2026-11-14T12:01:00.000Z",
      },
    ];
    client.proposalRows = [
      {
        id: "proposal-2",
        message_id: "message-2",
        kind: "npc",
        proposal: {
          kind: "npc",
          name: "Mara Fenwick",
          voice: "Low and unhurried.",
          auto: true,
        },
        state: "pending",
        problem: null,
        applied_automatically: false,
        created_at: "2026-11-14T12:01:00.000Z",
        updated_at: "2026-11-14T12:01:00.000Z",
      },
    ];
    const onProposals = vi.fn();
    const onLoaded = vi.fn();
    const onError = vi.fn();
    const unsubscribe = listenToCampaignProposals(
      "campaign-1",
      { onProposals, onLoaded },
      onError
    );

    fireSubscribed(client);
    await vi.waitFor(() => {
      expect(onProposals).toHaveBeenCalled();
    });
    // The campaign's conversations scope the message read, and every
    // conversation's proposals reach the thread — not only the selected
    // one's — so an auto proposal in the other conversation is applied
    // while the GM looks elsewhere.
    expect(client.seenFrom).toContain("assistant_conversations");
    expect(client.seenFrom).toContain("assistant_messages");
    expect(client.seenEq).toContainEqual({
      column: "campaign_id",
      value: "campaign-1",
    });
    // Only the conversations are listed in a query; the proposals
    // ride embedded on their replies, so no message-id list is built.
    expect(client.seenIn).toContainEqual({
      column: "conversation_id",
      values: ["conversation-1", "conversation-2"],
    });
    expect(client.seenIn).not.toContainEqual(
      expect.objectContaining({ column: "message_id" })
    );
    expect(onProposals).toHaveBeenLastCalledWith([
      {
        id: "proposal-2",
        messageId: "message-2",
        kind: "npc",
        proposal: {
          kind: "npc",
          name: "Mara Fenwick",
          voice: "Low and unhurried.",
          auto: true,
        },
        state: "pending",
        problem: null,
        appliedAutomatically: false,
        createdAt: "2026-11-14T12:01:00.000Z",
      },
    ]);
    expect(onLoaded).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    unsubscribe();
  });

  // Ticket #1233: the assistant topic is joined by every campaign GM,
  // but assistant conversations, messages and proposals are private to
  // their owning GM. Their listeners must therefore never apply a
  // broadcast row: a row-shaped broadcast only re-reads through the
  // access rules, and a payload-free refresh re-reads too — which is
  // also how another tab's apply/dismiss lands live.
  it("never applies broadcast row data to conversations, and a refresh re-reads them (#1233)", async () => {
    const client = setUpClient();
    const first: AssistantConversationRow = {
      id: "conversation-1",
      campaign_id: "campaign-1",
      owner_id: "gm-1",
      title: "Story planning",
      created_at: "2026-11-14T12:00:00.000Z",
      updated_at: "2026-11-14T12:00:00.000Z",
    };
    const broadcastOnly: AssistantConversationRow = {
      id: "conversation-2",
      campaign_id: "campaign-1",
      owner_id: "gm-2",
      title: "Someone else's conversation",
      created_at: "2026-11-14T12:01:00.000Z",
      updated_at: "2026-11-14T12:01:00.000Z",
    };
    client.conversationRows = [first];
    const onConversations = vi.fn();
    const unsubscribe = listenToConversations(
      "campaign-1",
      { onConversations, onLoaded: vi.fn() },
      vi.fn()
    );
    fireSubscribed(client);
    await vi.waitFor(() => {
      expect(onConversations).toHaveBeenCalled();
    });

    const fetchesBefore = client.seenFrom.filter(
      (table) => table === "assistant_conversations"
    ).length;
    fireBroadcast(client, "INSERT", {
      operation: "INSERT",
      table: "assistant_conversations",
      schema: "public",
      record: broadcastOnly,
      old_record: null,
    });
    // The row-shaped broadcast may only trigger a re-read; the fetched
    // rows still hold just the first conversation, so nothing applies.
    await vi.waitFor(() => {
      expect(
        client.seenFrom.filter((table) => table === "assistant_conversations")
          .length
      ).toBeGreaterThan(fetchesBefore);
    });
    expect(
      onConversations.mock.calls.some(([conversations]) =>
        (conversations as Array<{ id: string }>).some(
          (row) => row.id === "conversation-2"
        )
      )
    ).toBe(false);

    client.conversationRows = [first, broadcastOnly];
    fireBroadcast(client, "refresh", { kind: "refresh" });
    await vi.waitFor(() => {
      expect(onConversations).toHaveBeenLastCalledWith([
        expect.objectContaining({ id: "conversation-1" }),
        expect.objectContaining({
          id: "conversation-2",
          title: "Someone else's conversation",
        }),
      ]);
    });
    unsubscribe();
  });

  it("never applies broadcast row data to messages, and a refresh re-reads them (#1233)", async () => {
    const client = setUpClient();
    client.conversationRows = [
      {
        id: "conversation-1",
        campaign_id: "campaign-1",
        owner_id: "gm-1",
        title: "Story planning",
        created_at: "2026-11-14T12:00:00.000Z",
        updated_at: "2026-11-14T12:00:00.000Z",
      },
    ];
    const first: AssistantMessageRow = {
      id: "message-1",
      conversation_id: "conversation-1",
      role: "user",
      content: "First",
      stopped_partway: false,
      proposal_state: null,
      applied_version_id: null,
      image_paths: [],
      model_takes_tools: null,
      created_at: "2026-11-14T12:00:00.000Z",
      updated_at: "2026-11-14T12:00:00.000Z",
    };
    const broadcastOnly: AssistantMessageRow = {
      id: "message-2",
      conversation_id: "conversation-1",
      role: "assistant",
      content: "Someone else's reply",
      stopped_partway: false,
      proposal_state: null,
      applied_version_id: null,
      image_paths: [],
      model_takes_tools: null,
      created_at: "2026-11-14T12:01:00.000Z",
      updated_at: "2026-11-14T12:01:00.000Z",
    };
    client.messageRows = [first];
    const onMessages = vi.fn();
    const unsubscribe = listenToMessages(
      "conversation-1",
      { onMessages, onLoaded: vi.fn() },
      vi.fn()
    );
    await vi.waitFor(() => {
      expect(client.subscribeCbs.length).toBeGreaterThan(0);
    });
    fireSubscribed(client);
    await vi.waitFor(() => {
      expect(onMessages).toHaveBeenCalled();
    });

    const fetchesBefore = client.seenFrom.filter(
      (table) => table === "assistant_messages"
    ).length;
    fireBroadcast(client, "INSERT", {
      operation: "INSERT",
      table: "assistant_messages",
      schema: "public",
      record: broadcastOnly,
      old_record: null,
    });
    await vi.waitFor(() => {
      expect(
        client.seenFrom.filter((table) => table === "assistant_messages")
          .length
      ).toBeGreaterThan(fetchesBefore);
    });
    expect(
      onMessages.mock.calls.some(([messages]) =>
        (messages as Array<{ id: string }>).some(
          (row) => row.id === "message-2"
        )
      )
    ).toBe(false);

    client.messageRows = [first, broadcastOnly];
    fireBroadcast(client, "refresh", { kind: "refresh" });
    await vi.waitFor(() => {
      expect(onMessages).toHaveBeenLastCalledWith([
        expect.objectContaining({ id: "message-1", content: "First" }),
        expect.objectContaining({
          id: "message-2",
          content: "Someone else's reply",
        }),
      ]);
    });
    unsubscribe();
  });

  it("never applies broadcast row data to proposals, and a refresh re-reads them (#1233)", async () => {
    const client = setUpClient();
    client.conversationRows = [
      {
        id: "conversation-1",
        campaign_id: "campaign-1",
        owner_id: "gm-1",
        title: "Story planning",
        created_at: "2026-11-14T12:00:00.000Z",
        updated_at: "2026-11-14T12:00:00.000Z",
      },
    ];
    client.messageRows = [
      {
        id: "message-1",
        conversation_id: "conversation-1",
        role: "assistant",
        content: "Proposed 1 change",
        stopped_partway: false,
        proposal_state: null,
        applied_version_id: null,
        image_paths: [],
        model_takes_tools: null,
        created_at: "2026-11-14T12:00:00.000Z",
        updated_at: "2026-11-14T12:00:00.000Z",
      },
    ];
    const first: AssistantProposalRow = {
      id: "proposal-1",
      message_id: "message-1",
      kind: "npc",
      proposal: { kind: "npc", name: "Mara Fenwick" },
      state: "pending",
      problem: null,
      applied_automatically: false,
      created_at: "2026-11-14T12:00:00.000Z",
      updated_at: "2026-11-14T12:00:00.000Z",
    };
    const broadcastOnly: AssistantProposalRow = {
      id: "proposal-2",
      message_id: "message-1",
      kind: "npc",
      proposal: { kind: "npc", name: "Someone else's NPC" },
      state: "pending",
      problem: null,
      applied_automatically: false,
      created_at: "2026-11-14T12:01:00.000Z",
      updated_at: "2026-11-14T12:01:00.000Z",
    };
    client.proposalRows = [first];
    const onProposals = vi.fn();
    const unsubscribe = listenToCampaignProposals(
      "campaign-1",
      { onProposals, onLoaded: vi.fn() },
      vi.fn()
    );
    fireSubscribed(client);
    await vi.waitFor(() => {
      expect(onProposals).toHaveBeenCalled();
    });

    const fetchesBefore = client.seenFrom.filter(
      (table) => table === "assistant_conversations"
    ).length;
    fireBroadcast(client, "UPDATE", {
      operation: "UPDATE",
      table: "assistant_proposals",
      schema: "public",
      record: { ...broadcastOnly, state: "applied" },
      old_record: broadcastOnly,
    });
    await vi.waitFor(() => {
      expect(
        client.seenFrom.filter((table) => table === "assistant_conversations")
          .length
      ).toBeGreaterThan(fetchesBefore);
    });
    expect(
      onProposals.mock.calls.some(([proposals]) =>
        (proposals as Array<{ id: string }>).some(
          (row) => row.id === "proposal-2"
        )
      )
    ).toBe(false);

    client.proposalRows = [first, { ...broadcastOnly, state: "applied" }];
    fireBroadcast(client, "refresh", { kind: "refresh" });
    await vi.waitFor(() => {
      expect(onProposals).toHaveBeenLastCalledWith([
        expect.objectContaining({ id: "proposal-1", state: "pending" }),
        expect.objectContaining({ id: "proposal-2", state: "applied" }),
      ]);
    });
    unsubscribe();
  });

  it("refuses to listen for a campaign's proposals without a campaign", () => {
    const onError = vi.fn();
    listenToCampaignProposals(
      "",
      { onProposals: () => {}, onLoaded: () => {} },
      onError
    );
    expect(onError).toHaveBeenCalled();
  });
});
