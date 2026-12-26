import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("notistack", () => ({
  enqueueSnackbar: vi.fn(),
}));

import { enqueueSnackbar } from "notistack";
import { createBuilderConversation } from "api-calls/builder/createBuilderConversation";
import { listBuilderConversations } from "api-calls/builder/listBuilderConversations";
import { fetchBuilderConversation } from "api-calls/builder/fetchBuilderConversation";
import { saveBuilderProposalState } from "api-calls/builder/saveBuilderProposalState";
import { saveBuilderProposalEdit } from "api-calls/builder/saveBuilderProposalEdit";
import { deleteBuilderConversation } from "api-calls/builder/deleteBuilderConversation";
import {
  fetchBuilderSettings,
  saveBuilderSettings,
} from "api-calls/builder/builderSettings";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");

const mockedGetSupabaseClient = vi.mocked(getSupabaseClient);

// Seam under test: the builder client calls carry the signed-in creator as
// owner and the ruleset they named, read conversations back with their
// messages (proposal included), save only applied/dismissed proposal
// states, and keep the model pick on the signed-in user's own settings
// row. The access rules behind them are covered by the live tests; here
// the client is a stub.
const state = {
  userId: "creator-1" as string | null,
  inserted: [] as Array<{ table: string; row: Record<string, unknown> }>,
  upserted: [] as Array<{
    table: string;
    row: Record<string, unknown>;
    onConflict?: string;
  }>,
  updated: [] as Array<{ table: string; columns: Record<string, unknown> }>,
  filters: [] as string[],
  conversationRows: [] as Array<Record<string, unknown>>,
  conversationRow: null as Record<string, unknown> | null,
  messageRows: [] as Array<Record<string, unknown>>,
  settingsRow: null as Record<string, unknown> | null,
  updateResult: [{ id: "message-1" }] as Array<{ id: string }>,
  deleteResult: [{ id: "conversation-1" }] as Array<{ id: string }>,
};

function chain(table: string) {
  const query = {
    eq: (column: string, value: unknown) => {
      state.filters.push(`${table}.${column}=${String(value)}`);
      return query;
    },
    order: () =>
      Promise.resolve({
        data:
          table === "builder_messages"
            ? state.messageRows
            : state.conversationRows,
        error: null,
      }),
    maybeSingle: () =>
      Promise.resolve({
        data:
          table === "builder_settings"
            ? state.settingsRow
            : state.conversationRow,
        error: null,
      }),
  };
  return query;
}

beforeEach(() => {
  vi.mocked(enqueueSnackbar).mockClear();
  state.userId = "creator-1";
  state.inserted = [];
  state.upserted = [];
  state.updated = [];
  state.filters = [];
  state.conversationRows = [];
  state.conversationRow = null;
  state.messageRows = [];
  state.settingsRow = null;
  state.updateResult = [{ id: "message-1" }];
  state.deleteResult = [{ id: "conversation-1" }];
  mockedGetSupabaseClient.mockReturnValue({
    auth: {
      getSession: () =>
        Promise.resolve({
          data: {
            session: state.userId ? { user: { id: state.userId } } : null,
          },
          error: null,
        }),
    },
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        state.inserted.push({ table, row });
        return { data: null, error: null };
      },
      upsert: async (
        row: Record<string, unknown>,
        options?: { onConflict?: string }
      ) => {
        state.upserted.push({ table, row, onConflict: options?.onConflict });
        return { data: null, error: null };
      },
      delete: () => ({
        eq: (column: string, value: unknown) => {
          state.filters.push(`${table}.${column}=${String(value)}`);
          return {
            select: () =>
              Promise.resolve({ data: state.deleteResult, error: null }),
          };
        },
      }),
      update: (columns: Record<string, unknown>) => {
        state.updated.push({ table, columns });
        return {
          eq: () => ({
            select: () =>
              Promise.resolve({ data: state.updateResult, error: null }),
          }),
        };
      },
      select: () => chain(table),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

const conversationRow = {
  id: "conversation-1",
  ruleset_id: "ruleset-1",
  playset_id: null,
  owner_id: "creator-1",
  title: "Moves",
  created_at: "2026-12-15T12:00:00.000Z",
  updated_at: "2026-12-15T12:01:00.000Z",
};

describe("builder conversations client", () => {
  it("creates a conversation for the ruleset owned by the signed-in creator", async () => {
    const id = await createBuilderConversation({
      rulesetId: "ruleset-1",
      title: "  Moves  ",
    });

    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]?.table).toBe("builder_conversations");
    expect(state.inserted[0]?.row).toMatchObject({
      id,
      ruleset_id: "ruleset-1",
      owner_id: "creator-1",
      title: "Moves",
    });
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
  });

  it("titles an untitled conversation without sending an empty title", async () => {
    await createBuilderConversation({ rulesetId: "ruleset-1" });

    expect(state.inserted[0]?.row.title).toBe("New conversation");
  });

  it("refuses to create a conversation without a ruleset or a sign-in", async () => {
    await expect(
      createBuilderConversation({ rulesetId: "  " })
    ).rejects.toThrow(/ruleset/i);

    state.userId = null;
    await expect(
      createBuilderConversation({ rulesetId: "ruleset-1" })
    ).rejects.toThrow(/logged in/i);

    expect(state.inserted).toEqual([]);
  });

  it("lists the ruleset's conversations as documents", async () => {
    state.conversationRows = [
      conversationRow,
      { ...conversationRow, id: "conversation-2", title: "Stats" },
    ];

    await expect(
      listBuilderConversations({ rulesetId: "ruleset-1" })
    ).resolves.toEqual([
      {
        id: "conversation-1",
        rulesetId: "ruleset-1",
        playsetId: null,
        ownerId: "creator-1",
        title: "Moves",
        createdAt: "2026-12-15T12:00:00.000Z",
        updatedAt: "2026-12-15T12:01:00.000Z",
      },
      {
        id: "conversation-2",
        rulesetId: "ruleset-1",
        playsetId: null,
        ownerId: "creator-1",
        title: "Stats",
        createdAt: "2026-12-15T12:00:00.000Z",
        updatedAt: "2026-12-15T12:01:00.000Z",
      },
    ]);
    expect(state.filters).toContain(
      "builder_conversations.ruleset_id=ruleset-1"
    );
  });

  it("refuses to list conversations without a ruleset", async () => {
    await expect(
      listBuilderConversations({ rulesetId: "" })
    ).rejects.toThrow(/ruleset/i);
  });

  it("creates and lists a conversation for a playset, naming no ruleset", async () => {
    const id = await createBuilderConversation({
      playsetId: "playset-1",
      title: "Locations",
    });

    expect(state.inserted[0]?.row).toMatchObject({
      id,
      playset_id: "playset-1",
      ruleset_id: null,
      owner_id: "creator-1",
      title: "Locations",
    });

    state.conversationRows = [
      {
        id: "conversation-9",
        ruleset_id: null,
        playset_id: "playset-1",
        owner_id: "creator-1",
        title: "Locations",
        created_at: "2026-12-15T12:00:00.000Z",
        updated_at: "2026-12-15T12:01:00.000Z",
      },
    ];
    await expect(
      listBuilderConversations({ playsetId: "playset-1" })
    ).resolves.toEqual([
      {
        id: "conversation-9",
        rulesetId: null,
        playsetId: "playset-1",
        ownerId: "creator-1",
        title: "Locations",
        createdAt: "2026-12-15T12:00:00.000Z",
        updatedAt: "2026-12-15T12:01:00.000Z",
      },
    ]);
    expect(state.filters).toContain(
      "builder_conversations.playset_id=playset-1"
    );
  });

  it("reads a playset conversation back naming the playset and no ruleset", async () => {
    state.conversationRow = {
      id: "conversation-9",
      ruleset_id: null,
      playset_id: "playset-1",
      owner_id: "creator-1",
      title: "Locations",
      created_at: "2026-12-15T12:00:00.000Z",
      updated_at: "2026-12-15T12:01:00.000Z",
    };
    state.messageRows = [];

    await expect(
      fetchBuilderConversation({ conversationId: "conversation-9" })
    ).resolves.toMatchObject({
      conversation: {
        id: "conversation-9",
        rulesetId: null,
        playsetId: "playset-1",
        ownerId: "creator-1",
        title: "Locations",
      },
      messages: [],
    });
  });

  it("refuses a conversation naming both targets or neither", async () => {
    await expect(
      createBuilderConversation({
        rulesetId: "ruleset-1",
        playsetId: "playset-1",
      } as unknown as { playsetId: string })
    ).rejects.toThrow(/exactly one/i);
    await expect(
      createBuilderConversation({} as unknown as { playsetId: string })
    ).rejects.toThrow(/exactly one/i);
    await expect(
      listBuilderConversations({
        rulesetId: "ruleset-1",
        playsetId: "playset-1",
      } as unknown as { playsetId: string })
    ).rejects.toThrow(/exactly one/i);
    expect(state.inserted).toEqual([]);
  });

  it("reads a conversation back with its messages and their proposals", async () => {
    state.conversationRow = conversationRow;
    state.messageRows = [
      {
        id: "message-1",
        conversation_id: "conversation-1",
        role: "user",
        content: "Add a move.",
        stopped_partway: false,
        proposal: null,
        proposal_state: null,
        edited_proposal: null,
        created_at: "2026-12-15T12:00:30.000Z",
        updated_at: "2026-12-15T12:00:30.000Z",
      },
      {
        id: "message-2",
        conversation_id: "conversation-1",
        role: "assistant",
        content: "Here is a move.",
        stopped_partway: true,
        proposal: { change: "add-move" },
        proposal_state: "pending",
        edited_proposal: { kind: "npc", name: "Edited ferryman" },
        created_at: "2026-12-15T12:00:40.000Z",
        updated_at: "2026-12-15T12:00:40.000Z",
      },
    ];

    await expect(
      fetchBuilderConversation({ conversationId: "conversation-1" })
    ).resolves.toEqual({
      conversation: {
        id: "conversation-1",
        rulesetId: "ruleset-1",
        playsetId: null,
        ownerId: "creator-1",
        title: "Moves",
        createdAt: "2026-12-15T12:00:00.000Z",
        updatedAt: "2026-12-15T12:01:00.000Z",
      },
      messages: [
        {
          id: "message-1",
          conversationId: "conversation-1",
          role: "user",
          content: "Add a move.",
          stoppedPartway: false,
          proposal: null,
          proposalState: null,
          editedProposal: null,
          createdAt: "2026-12-15T12:00:30.000Z",
        },
        {
          id: "message-2",
          conversationId: "conversation-1",
          role: "assistant",
          content: "Here is a move.",
          stoppedPartway: true,
          proposal: { change: "add-move" },
          proposalState: "pending",
          editedProposal: { kind: "npc", name: "Edited ferryman" },
          createdAt: "2026-12-15T12:00:40.000Z",
        },
      ],
    });
    expect(state.filters).toContain(
      "builder_messages.conversation_id=conversation-1"
    );
  });

  it("reads a conversation nobody owns as null, without its messages", async () => {
    state.conversationRow = null;

    await expect(
      fetchBuilderConversation({ conversationId: "conversation-1" })
    ).resolves.toBeNull();
    expect(
      state.filters.some((filter) => filter.startsWith("builder_messages."))
    ).toBe(false);
  });

  it("deletes a conversation by id, its messages following by cascade", async () => {
    await deleteBuilderConversation({ conversationId: "conversation-1" });

    expect(state.filters).toContain(
      "builder_conversations.id=conversation-1"
    );
  });

  it("reads a delete matching no row as not found", async () => {
    state.deleteResult = [];

    await expect(
      deleteBuilderConversation({ conversationId: "conversation-9" })
    ).rejects.toThrow(/not found/i);
  });

  it("saves a proposal as applied or dismissed on its message", async () => {
    await saveBuilderProposalState({
      messageId: "message-1",
      state: "applied",
    });
    await saveBuilderProposalState({
      messageId: "message-1",
      state: "dismissed",
    });

    expect(state.updated).toEqual([
      { table: "builder_messages", columns: { proposal_state: "applied" } },
      { table: "builder_messages", columns: { proposal_state: "dismissed" } },
    ]);
  });

  it("refuses proposal states that are not an outcome, and messages that match no row", async () => {
    for (const bad of ["pending", "invalid", null]) {
      await expect(
        saveBuilderProposalState({
          messageId: "message-1",
          state: bad as unknown as "applied",
        })
      ).rejects.toThrow(/applied|dismissed/i);
    }
    expect(state.updated).toEqual([]);

    state.updateResult = [];
    await expect(
      saveBuilderProposalState({
        messageId: "message-1",
        state: "dismissed",
      })
    ).rejects.toThrow(/not found/i);
  });

  it("saves an edited proposal version on its message (#381)", async () => {
    const edited = { kind: "npc", name: "Miri of the Tide Gate" };
    await saveBuilderProposalEdit({
      messageId: "message-1",
      editedProposal: edited,
    });

    expect(state.updated).toEqual([
      {
        table: "builder_messages",
        columns: { edited_proposal: edited },
      },
    ]);
  });

  it("refuses an edited proposal save with no message, no edit, or no matching row (#381)", async () => {
    await expect(
      saveBuilderProposalEdit({ messageId: " ", editedProposal: {} })
    ).rejects.toThrow(/message is required/i);
    await expect(
      saveBuilderProposalEdit({
        messageId: "message-1",
        editedProposal: null,
      })
    ).rejects.toThrow(/edited proposal is required/i);
    expect(state.updated).toEqual([]);

    state.updateResult = [];
    await expect(
      saveBuilderProposalEdit({
        messageId: "message-9",
        editedProposal: { kind: "lore", name: "Edited tithe" },
      })
    ).rejects.toThrow(/not found/i);
  });

  it("returns null settings until the user saves a model pick", async () => {
    await expect(fetchBuilderSettings()).resolves.toBeNull();
  });

  it("saves the model pick on the signed-in user's row and reads it back", async () => {
    await saveBuilderSettings({ model: "  test-model  " });

    expect(state.upserted).toEqual([
      {
        table: "builder_settings",
        row: {
          user_id: "creator-1",
          model: "test-model",
          ruleset_id: null,
          playset_id: null,
        },
        onConflict: "user_id",
      },
    ]);

    state.settingsRow = {
      user_id: "creator-1",
      ruleset_id: null,
      playset_id: null,
      model: "test-model",
      created_at: "2026-12-15T12:00:00.000Z",
      updated_at: "2026-12-15T12:02:00.000Z",
    };
    await expect(fetchBuilderSettings()).resolves.toEqual({
      model: "test-model",
      updatedAt: "2026-12-15T12:02:00.000Z",
    });
    expect(state.filters).toContain("builder_settings.user_id=creator-1");
  });

  it("saves the model pick naming a playset target, and reads it for that target", async () => {
    await saveBuilderSettings({
      model: "playset-model",
      target: { playsetId: "playset-1" },
    });

    expect(state.upserted[0]?.row).toMatchObject({
      user_id: "creator-1",
      model: "playset-model",
      ruleset_id: null,
      playset_id: "playset-1",
    });

    state.settingsRow = {
      user_id: "creator-1",
      ruleset_id: null,
      playset_id: "playset-1",
      model: "playset-model",
      created_at: "2026-12-15T12:00:00.000Z",
      updated_at: "2026-12-15T12:02:00.000Z",
    };
    await expect(
      fetchBuilderSettings({ playsetId: "playset-1" })
    ).resolves.toEqual({
      model: "playset-model",
      updatedAt: "2026-12-15T12:02:00.000Z",
    });
    // A pick saved for a playset is not the pick for a ruleset.
    await expect(
      fetchBuilderSettings({ rulesetId: "ruleset-1" })
    ).resolves.toBeNull();
  });

  it("saves clearing the model pick back to null", async () => {
    await saveBuilderSettings({ model: null });

    expect(state.upserted[0]?.row).toMatchObject({ model: null });
  });

  it("refuses settings calls while signed out", async () => {
    state.userId = null;

    await expect(fetchBuilderSettings()).rejects.toThrow(/logged in/i);
    await expect(
      saveBuilderSettings({ model: "test-model" })
    ).rejects.toThrow(/logged in/i);
    expect(state.upserted).toEqual([]);
  });

  it("shows a friendly error with a reference when a builder call fails", async () => {
    const consoleSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    try {
      await expect(
        createBuilderConversation({ rulesetId: "  " })
      ).rejects.toThrow(/ruleset/i);
      await expect(
        saveBuilderProposalState({
          messageId: "message-1",
          state: "pending" as unknown as "applied",
        })
      ).rejects.toThrow(/applied|dismissed/i);
      await expect(listBuilderConversations({ rulesetId: "" })).rejects.toThrow(
        /ruleset/i
      );
      await expect(
        fetchBuilderConversation({ conversationId: "" })
      ).rejects.toThrow(/conversation/i);

      state.userId = null;
      await expect(saveBuilderSettings({ model: "test-model" })).rejects.toThrow(
        /logged in/i
      );
      await expect(fetchBuilderSettings()).rejects.toThrow(/logged in/i);
    } finally {
      consoleSpy.mockRestore();
    }

    const messages = vi
      .mocked(enqueueSnackbar)
      .mock.calls.map(([message]) => message as string);
    expect(messages).toEqual([
      expect.stringMatching(
        /^Failed to start conversation\. \(ref: [A-Z0-9]{6}\)$/
      ),
      expect.stringMatching(
        /^Failed to save the proposal state\. \(ref: [A-Z0-9]{6}\)$/
      ),
      expect.stringMatching(
        /^Failed to read builder conversations\. \(ref: [A-Z0-9]{6}\)$/
      ),
      expect.stringMatching(
        /^Failed to read builder conversation\. \(ref: [A-Z0-9]{6}\)$/
      ),
      expect.stringMatching(
        /^Failed to save builder settings\. \(ref: [A-Z0-9]{6}\)$/
      ),
      expect.stringMatching(
        /^Failed to read builder settings\. \(ref: [A-Z0-9]{6}\)$/
      ),
    ]);
  });
});
