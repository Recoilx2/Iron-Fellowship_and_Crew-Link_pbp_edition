import { afterEach, describe, expect, it } from "vitest";

import { applyRulesetChange } from "api-calls/rulesets/applyRulesetChange";
import { listRulesetChanges } from "api-calls/rulesets/listRulesetChanges";
import { undoRulesetChange } from "api-calls/rulesets/undoRulesetChange";
import { getSupabaseClient } from "config/supabase.config";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

// Applying a change through the client call (#320): the singleton
// client is signed in as the person acting, as in the app, and every
// outcome is read back with the service key, because the refused and
// applied states are the point, not the creator's own view of them.
// The proposal-message cases read the builder conversation tables of
// #315, whose migration sorts before this ticket's; they run once
// both migrations are on the stack.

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

const move = { _id: "move_1", name: "New Move" };
const addMove = {
  kind: "move",
  operation: "add",
  targetId: "move_1",
  parentId: "moves_1",
  object: move,
} as const;
const removeMove = {
  kind: "move",
  operation: "remove",
  targetId: "move_1",
  parentId: "moves_1",
} as const;

describe.skipIf(!config)("applying a ruleset change (#320)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let rulesetIds: string[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    if (rulesetIds.length > 0) {
      await adminClient(cfg)
        .from("rulesets")
        .delete()
        .in("id", rulesetIds);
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

  async function createUserRuleset(creator: LivePerson) {
    const { data, error } = await creator.client
      .from("rulesets")
      .insert({
        name: "My Ruleset",
        creator: creator.userId,
        source: "user",
        content: { _id: "mine", type: "ruleset", title: "Mine", moves: {} },
        settings: { actionTotalCap: 12 },
      })
      .select("id,content,settings,updated_at")
      .single();
    if (error) throw error;
    rulesetIds.push(data.id as string);
    return data as {
      id: string;
      content: Record<string, unknown>;
      settings: Record<string, unknown>;
      updated_at: string;
    };
  }

  async function readRuleset(id: string) {
    const { data, error } = await adminClient(cfg)
      .from("rulesets")
      .select("id,content,settings,updated_at")
      .eq("id", id)
      .single();
    if (error) throw error;
    return data as {
      id: string;
      content: Record<string, unknown>;
      settings: Record<string, unknown>;
      updated_at: string;
    };
  }

  async function readChanges(rulesetId: string) {
    const { data, error } = await adminClient(cfg)
      .from("ruleset_changes")
      .select("*")
      .eq("ruleset_id", rulesetId)
      .order("created_at", { ascending: true });
    if (error) throw error;
    return data as Array<Record<string, unknown>>;
  }

  async function expectRefusal(
    person: LivePerson,
    params: Parameters<typeof applyRulesetChange>[0],
    message: RegExp
  ): Promise<void> {
    await signInAs(person);
    let caught: unknown;
    try {
      await applyRulesetChange(params);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeTruthy();
    expect((caught as { message?: unknown }).message).toMatch(message);
  }

  it("applies a change: content and settings update and one change is recorded together, readable only by the creator", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const row = await createUserRuleset(creator);
    const newContent = {
      _id: "mine",
      type: "ruleset",
      title: "Mine",
      moves: { move_1: move },
    };

    await signInAs(creator);
    const result = await applyRulesetChange({
      rulesetId: row.id,
      content: newContent,
      settings: { actionTotalCap: 10 },
      change: addMove,
      before: null,
      after: move,
      expectedUpdatedAt: row.updated_at,
    });

    const after = await readRuleset(row.id);
    expect(after.content).toEqual(newContent);
    expect(after.settings).toEqual({ actionTotalCap: 10 });
    expect(after.updated_at).toBe(result.updatedAt);

    expect(await readChanges(row.id)).toEqual([
      expect.objectContaining({
        id: result.changeId,
        ruleset_id: row.id,
        change: addMove,
        before_object: null,
        after_object: move,
        applied_by: creator.userId,
        undone: false,
        undo_of: null,
      }),
    ]);

    // The creator reads the history; another signed-in user reads none.
    const ownRead = await creator.client
      .from("ruleset_changes")
      .select("id")
      .eq("ruleset_id", row.id);
    expect(ownRead.error).toBeNull();
    expect(ownRead.data).toHaveLength(1);
    const otherRead = await other.client
      .from("ruleset_changes")
      .select("id")
      .eq("ruleset_id", row.id);
    expect(otherRead.error).toBeNull();
    expect(otherRead.data).toEqual([]);

    // Even the creator cannot write a history row directly: rows are
    // recorded only by apply_ruleset_change, with their content write.
    const forged = await creator.client.from("ruleset_changes").insert({
      ruleset_id: row.id,
      change: addMove,
      before_object: null,
      after_object: move,
      applied_by: creator.userId,
    });
    expect(forged.error).toBeTruthy();
    expect(await readChanges(row.id)).toHaveLength(1);
  });

  it("refuses a non-creator and changes nothing", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const row = await createUserRuleset(creator);

    await expectRefusal(
      other,
      {
        rulesetId: row.id,
        content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
        settings: {},
        change: addMove,
        before: null,
        after: move,
        expectedUpdatedAt: row.updated_at,
      },
      /only the ruleset creator can apply a change/i
    );

    const after = await readRuleset(row.id);
    expect(after.content).toEqual(row.content);
    expect(after.settings).toEqual(row.settings);
    expect(after.updated_at).toBe(row.updated_at);
    expect(await readChanges(row.id)).toEqual([]);
  });

  it("refuses a stale updated_at and changes nothing", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const row = await createUserRuleset(creator);

    await signInAs(creator);
    const first = await applyRulesetChange({
      rulesetId: row.id,
      content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
      settings: { actionTotalCap: 10 },
      change: addMove,
      before: null,
      after: move,
      expectedUpdatedAt: row.updated_at,
    });

    await expectRefusal(
      creator,
      {
        rulesetId: row.id,
        content: { _id: "mine", type: "ruleset", moves: {} },
        settings: { actionTotalCap: 12 },
        change: removeMove,
        before: move,
        after: null,
        expectedUpdatedAt: row.updated_at,
      },
      /the ruleset changed; try again/i
    );

    const after = await readRuleset(row.id);
    expect(after.settings).toEqual({ actionTotalCap: 10 });
    expect(after.updated_at).toBe(first.updatedAt);
    expect(await readChanges(row.id)).toHaveLength(1);
  });

  it("marks the undone change undone in the same step that restores the content", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const row = await createUserRuleset(creator);

    await signInAs(creator);
    const applied = await applyRulesetChange({
      rulesetId: row.id,
      content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
      settings: { actionTotalCap: 10 },
      change: addMove,
      before: null,
      after: move,
      expectedUpdatedAt: row.updated_at,
    });

    const undone = await applyRulesetChange({
      rulesetId: row.id,
      content: row.content,
      settings: row.settings,
      change: removeMove,
      before: move,
      after: null,
      expectedUpdatedAt: applied.updatedAt,
      undoOf: applied.changeId,
    });

    const after = await readRuleset(row.id);
    expect(after.content).toEqual(row.content);
    expect(after.settings).toEqual(row.settings);
    expect(after.updated_at).toBe(undone.updatedAt);

    const changes = await readChanges(row.id);
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({
      id: applied.changeId,
      undone: true,
    });
    expect(changes[1]).toMatchObject({
      id: undone.changeId,
      change: removeMove,
      before_object: move,
      after_object: null,
      undone: false,
      undo_of: applied.changeId,
    });
  });

  it("refuses undo_of naming another ruleset's change or a change already undone, and changes nothing", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const rowA = await createUserRuleset(creator);
    const rowB = await createUserRuleset(creator);

    await signInAs(creator);
    const appliedB = await applyRulesetChange({
      rulesetId: rowB.id,
      content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
      settings: rowB.settings,
      change: addMove,
      before: null,
      after: move,
      expectedUpdatedAt: rowB.updated_at,
    });
    const appliedA = await applyRulesetChange({
      rulesetId: rowA.id,
      content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
      settings: rowA.settings,
      change: addMove,
      before: null,
      after: move,
      expectedUpdatedAt: rowA.updated_at,
    });

    // Another ruleset's change cannot be undone through this ruleset.
    await expectRefusal(
      creator,
      {
        rulesetId: rowA.id,
        content: rowA.content,
        settings: rowA.settings,
        change: removeMove,
        before: move,
        after: null,
        expectedUpdatedAt: appliedA.updatedAt,
        undoOf: appliedB.changeId,
      },
      /belongs to another ruleset/i
    );
    expect(await readChanges(rowA.id)).toMatchObject([
      { id: appliedA.changeId, undone: false },
    ]);

    const undoneA = await applyRulesetChange({
      rulesetId: rowA.id,
      content: rowA.content,
      settings: rowA.settings,
      change: removeMove,
      before: move,
      after: null,
      expectedUpdatedAt: appliedA.updatedAt,
      undoOf: appliedA.changeId,
    });

    // The same change cannot be undone twice.
    await expectRefusal(
      creator,
      {
        rulesetId: rowA.id,
        content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
        settings: rowA.settings,
        change: addMove,
        before: null,
        after: move,
        expectedUpdatedAt: undoneA.updatedAt,
        undoOf: appliedA.changeId,
      },
      /already undone/i
    );

    const afterA = await readRuleset(rowA.id);
    expect(afterA.content).toEqual(rowA.content);
    expect(afterA.updated_at).toBe(undoneA.updatedAt);
    expect(await readChanges(rowA.id)).toHaveLength(2);
    expect(await readChanges(rowB.id)).toMatchObject([
      { id: appliedB.changeId, undone: false },
    ]);
  });

  it("stores content keys in jsonb order, not the order they were sent in (#594)", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const row = await createUserRuleset(creator);

    // jsonb does not keep a JS object's key order: it stores keys by
    // length, then bytewise. Sent zeta/alpha/mid, storage reads back
    // mid (3 letters), zeta (4), alpha (5) — so a position in a
    // dictionary is a recorded index, never an order storage keeps.
    const sent = {
      _id: "mine",
      type: "ruleset",
      moves: {
        zeta: { _id: "move_zeta", name: "Zeta" },
        alpha: { _id: "move_alpha", name: "Alpha" },
        mid: { _id: "move_mid", name: "Mid" },
      },
    };

    await signInAs(creator);
    await applyRulesetChange({
      rulesetId: row.id,
      content: sent,
      settings: row.settings,
      change: addMove,
      before: null,
      after: move,
      expectedUpdatedAt: row.updated_at,
    });

    const after = await readRuleset(row.id);
    expect(after.content).toEqual(sent);
    expect(
      Object.keys(after.content.moves as Record<string, unknown>)
    ).toEqual(["mid", "zeta", "alpha"]);
  });

  it("applies and undoes a change with no proposal message as the creator, and refuses anyone else both (#717)", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const row = await createUserRuleset(creator);
    const lowerCap = {
      kind: "setting",
      operation: "edit",
      targetId: "actionTotalCap",
      value: 10,
    } as const;
    const alwaysValid = () => "";

    // The path the hand editors take: no proposal message at all.
    await signInAs(creator);
    const applied = await applyRulesetChange({
      rulesetId: row.id,
      content: row.content,
      settings: { actionTotalCap: 10 },
      change: lowerCap,
      before: 12,
      after: 10,
      expectedUpdatedAt: row.updated_at,
    });
    const recorded = (await listRulesetChanges({ rulesetId: row.id })).find(
      (entry) => entry.id === applied.changeId
    );
    expect(recorded).toMatchObject({
      change: lowerCap,
      before: 12,
      after: 10,
      undone: false,
      undoOf: null,
    });
    expect((await readRuleset(row.id)).settings).toEqual({
      actionTotalCap: 10,
    });

    // Another signed-in user is refused both the apply and the undo,
    // and the ruleset and its history stay as the creator left them.
    await expectRefusal(
      other,
      {
        rulesetId: row.id,
        content: row.content,
        settings: { actionTotalCap: 8 },
        change: { ...lowerCap, value: 8 },
        before: 10,
        after: 8,
        expectedUpdatedAt: applied.updatedAt,
      },
      /only the ruleset creator can apply a change/i
    );
    await signInAs(other);
    let undoRefusal: unknown;
    try {
      await undoRulesetChange({
        rulesetId: row.id,
        content: row.content,
        settings: { actionTotalCap: 10 },
        expectedUpdatedAt: applied.updatedAt,
        recorded: recorded as NonNullable<typeof recorded>,
        validate: alwaysValid,
      });
    } catch (error) {
      undoRefusal = error;
    }
    expect((undoRefusal as { message?: unknown } | undefined)?.message).toMatch(
      /only the ruleset creator can apply a change/i
    );
    expect(await readChanges(row.id)).toHaveLength(1);
    expect((await readRuleset(row.id)).settings).toEqual({
      actionTotalCap: 10,
    });

    // The creator undoes it: the setting is restored and the change
    // is marked undone beside its recorded inverse.
    await signInAs(creator);
    const undone = await undoRulesetChange({
      rulesetId: row.id,
      content: row.content,
      settings: { actionTotalCap: 10 },
      expectedUpdatedAt: applied.updatedAt,
      recorded: recorded as NonNullable<typeof recorded>,
      validate: alwaysValid,
    });
    expect((await readRuleset(row.id)).settings).toEqual({
      actionTotalCap: 12,
    });
    const changes = await readChanges(row.id);
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ id: applied.changeId, undone: true });
    expect(changes[1]).toMatchObject({
      id: undone.changeId,
      undo_of: applied.changeId,
      undone: false,
    });
  });

  async function insertProposal(
    creator: LivePerson,
    rulesetId: string,
    proposalState: string
  ): Promise<string> {
    const { data: conversation, error: conversationError } =
      await creator.client
        .from("builder_conversations")
        .insert({
          ruleset_id: rulesetId,
          owner_id: creator.userId,
          title: "Moves",
        })
        .select("id")
        .single();
    if (conversationError) throw conversationError;
    const { data: message, error: messageError } = await creator.client
      .from("builder_messages")
      .insert({
        conversation_id: conversation.id,
        role: "assistant",
        content: "Here is a move.",
        proposal: addMove,
        proposal_state: proposalState,
      })
      .select("id")
      .single();
    if (messageError) throw messageError;
    return message.id as string;
  }

  async function readProposal(messageId: string): Promise<{
    proposalState: string;
    proposal: Record<string, unknown>;
  }> {
    const { data, error } = await adminClient(cfg)
      .from("builder_messages")
      .select("proposal_state,proposal")
      .eq("id", messageId)
      .single();
    if (error) throw error;
    return {
      proposalState: data.proposal_state as string,
      proposal: data.proposal as Record<string, unknown>,
    };
  }

  async function readProposalState(messageId: string): Promise<string> {
    return (await readProposal(messageId)).proposalState;
  }

  it("marks the proposal's message applied in the same step as applying its change", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const row = await createUserRuleset(creator);
    const messageId = await insertProposal(creator, row.id, "pending");

    await signInAs(creator);
    await applyRulesetChange({
      rulesetId: row.id,
      content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
      settings: row.settings,
      change: addMove,
      before: { _id: "move_0", name: "Replaced Move" },
      after: move,
      expectedUpdatedAt: row.updated_at,
      proposalMessageId: messageId,
    });

    expect(await readProposalState(messageId)).toBe("applied");
    // The before is recorded beside the saved proposal (#593), so
    // the card a reload re-reads can preview what the change
    // replaced; the saved change itself is untouched.
    const saved = await readProposal(messageId);
    expect(saved.proposal.before).toEqual({
      _id: "move_0",
      name: "Replaced Move",
    });
    expect(saved.proposal.kind).toBe("move");
    expect(await readChanges(row.id)).toHaveLength(1);
  });

  it("refuses a proposal message outside the caller's conversation on this ruleset, an unknown one, and one not pending, changing nothing", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const row = await createUserRuleset(creator);
    const otherRow = await createUserRuleset(creator);
    const foreignMessageId = await insertProposal(
      creator,
      otherRow.id,
      "pending"
    );
    const invalidMessageId = await insertProposal(creator, row.id, "invalid");

    for (const [proposalMessageId, refusal] of [
      [foreignMessageId, /not in your conversation on this ruleset/i],
      [crypto.randomUUID(), /not in your conversation on this ruleset/i],
      [invalidMessageId, /only a pending proposal can be applied/i],
    ] as const) {
      await expectRefusal(
        creator,
        {
          rulesetId: row.id,
          content: { _id: "mine", type: "ruleset", moves: { move_1: move } },
          settings: row.settings,
          change: addMove,
          before: null,
          after: move,
          expectedUpdatedAt: row.updated_at,
          proposalMessageId,
        },
        refusal
      );
    }

    const after = await readRuleset(row.id);
    expect(after.updated_at).toBe(row.updated_at);
    expect(await readChanges(row.id)).toEqual([]);
    expect(await readProposalState(foreignMessageId)).toBe("pending");
    expect(await readProposalState(invalidMessageId)).toBe("invalid");
  });
});
