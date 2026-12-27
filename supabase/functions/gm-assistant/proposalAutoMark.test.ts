/**
 * Server tests for the GM assistant's auto mark (ticket #412, spec #251):
 * with the GM's approval mode on auto-apply, the server marks each world
 * proposal it saves and streams as auto, so the GM's browser applies it
 * without a click. With explicit approval (the default) it marks
 * nothing, so every proposal waits for Apply. A post draft is never
 * marked, whatever the mode: it only ever goes to the composer, and
 * nothing in this path writes a chat post. A proposal the server refused
 * is never marked either — there is nothing for the browser to apply.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST calls and the stand-in model going through one
 * injected fetch, via the shared harness in testHarness.ts. What this
 * catches: the settings read that decides the mode, the mark on the saved
 * row and on the streamed event, and the draft's and a refusal's
 * exclusion. What it misses (covered by the live tests): real row-level
 * security and the real upstream.
 */
import { describe, expect, it } from "vitest";

import {
  CAMPAIGN_A,
  CONVERSATION_ID,
  GM_ID,
  WORLD_A,
  baseEnv,
  chatRequest,
  makeFake as makeHarnessFake,
  type Recorded,
  type Row,
  type ScriptedCall,
  type ScriptedReply,
} from "./testHarness";
import { createGmAssistantHandler } from "./handler";

const OOC_NAME = "Out of character";
const CHANNEL_A_OOC = "66666666-6666-4666-8666-bbbbbbbbbbbb";
const DRAFT_TEXT = "What do you all make of the keeper's offer?";

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [{ id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" }],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_npcs: [],
    world_npc_gm_details: [],
    world_locations: [],
    world_lore: [],
    world_notes: [],
    world_note_contents: [],
    campaign_notes: [],
    campaign_note_contents: [],
    chat_channels: [
      { id: CHANNEL_A_OOC, campaign_id: CAMPAIGN_A, name: OOC_NAME },
    ],
    assistant_conversations: [
      { id: CONVERSATION_ID, campaign_id: CAMPAIGN_A },
    ],
    assistant_messages: [],
  };
}

/** The GM's own settings row for the campaign, with the chosen approval mode. */
function tablesWithApprovalMode(approvalMode: string): Record<string, Row[]> {
  const tables = defaultTables();
  tables.assistant_settings = [
    {
      campaign_id: CAMPAIGN_A,
      gm_id: GM_ID,
      model: null,
      approval_mode: approvalMode,
    },
  ];
  return tables;
}

function makeFake(options: {
  tables: Record<string, Row[]>;
  replies: ScriptedReply[];
}) {
  return makeHarnessFake({
    tables: options.tables,
    replies: options.replies,
  });
}

/** One world proposal the model makes: a new NPC with a voice. */
function npcCall(name: string): ScriptedCall {
  return {
    id: "call-1",
    name: "propose_campaign_item",
    arguments: JSON.stringify({
      kind: "npc",
      name,
      voice: "Low and unhurried.",
    }),
  };
}

function draftCall(): ScriptedCall {
  return {
    id: "call-1",
    name: "draft_channel_post",
    arguments: JSON.stringify({ channel: OOC_NAME, text: DRAFT_TEXT }),
  };
}

/** Every saved proposal row, in the order the server wrote them. */
function proposalSaves(calls: Recorded[]): Array<Record<string, unknown>> {
  return calls
    .filter(
      (call) =>
        call.url.includes("/rest/v1/assistant_proposals") &&
        call.method === "POST",
    )
    .map((call) => call.body as Record<string, unknown>);
}

/** Every write to the chat posts table — a draft must never make one. */
function chatPostWrites(calls: Recorded[]): Recorded[] {
  return calls.filter(
    (call) => call.url.includes("/rest/v1/chat_posts") && call.method === "POST",
  );
}

/** The proposal events the reply streamed back, in order. */
function proposalEvents(
  payloads: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return payloads.filter((payload) => payload.type === "proposal");
}

async function runChat(
  fake: ReturnType<typeof makeFake>,
): Promise<Array<Record<string, unknown>>> {
  const handle = createGmAssistantHandler(baseEnv(), fake.fetchImpl);
  const res = await handle(chatRequest("Make an NPC"));
  expect(res.status).toBe(200);
  const text = await res.text();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((payload) => payload !== "[DONE]")
    .map((payload) => JSON.parse(payload) as Record<string, unknown>);
}

describe("gm assistant auto mark (#412)", () => {
  it("marks a world proposal auto on auto-apply, reading the GM's own approval mode", async () => {
    const fake = makeFake({
      tables: tablesWithApprovalMode("auto-apply"),
      replies: [
        { chunks: ["Here is an NPC."], toolCalls: [npcCall("Mara Fenwick")] },
      ],
    });
    const payloads = await runChat(fake);

    // The mode is the GM's own row for this campaign: another GM's mode
    // never decides this turn.
    const settingsRead = fake.calls.find(
      (call) =>
        call.url.includes("/rest/v1/assistant_settings") &&
        call.url.includes("approval_mode"),
    );
    expect(settingsRead?.url).toContain(`campaign_id=eq.${CAMPAIGN_A}`);
    expect(settingsRead?.url).toContain(`gm_id=eq.${GM_ID}`);

    // The saved proposal carries the mark in its own payload, so a reload
    // still reads it as one to apply without a click (no column of its
    // own).
    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "npc", state: "pending" });
    expect(saves[0].proposal).toMatchObject({
      kind: "npc",
      name: "Mara Fenwick",
      voice: "Low and unhurried.",
      auto: true,
    });

    // The streamed event carries the same marked payload.
    const [event] = proposalEvents(payloads);
    expect(event).toMatchObject({ type: "proposal", kind: "npc", state: "pending" });
    expect(event?.proposal).toMatchObject({ auto: true });
  });

  it("leaves a world proposal unmarked with explicit approval", async () => {
    const fake = makeFake({
      tables: tablesWithApprovalMode("explicit"),
      replies: [
        { chunks: ["Here is an NPC."], toolCalls: [npcCall("Mara Fenwick")] },
      ],
    });
    const payloads = await runChat(fake);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    const saved = saves[0].proposal as Record<string, unknown>;
    expect(saved).toMatchObject({ kind: "npc", name: "Mara Fenwick" });
    expect(saved.auto).toBeUndefined();

    const [event] = proposalEvents(payloads);
    expect(
      (event?.proposal as Record<string, unknown> | undefined)?.auto,
    ).toBeUndefined();
  });

  it("marks nothing auto when the GM has no settings row at all", async () => {
    // A campaign the GM has never opened the options on: explicit is the
    // default, so nothing is applied without a click.
    const fake = makeFake({
      tables: defaultTables(),
      replies: [
        { chunks: ["Here is an NPC."], toolCalls: [npcCall("Mara Fenwick")] },
      ],
    });
    const payloads = await runChat(fake);

    const saved = proposalSaves(fake.calls)[0].proposal as Record<string, unknown>;
    expect(saved.auto).toBeUndefined();
    expect(
      (proposalEvents(payloads)[0]?.proposal as Record<string, unknown>).auto,
    ).toBeUndefined();
  });

  it("leaves the kinds this ticket does not cover unmarked: #422 extends them", async () => {
    // The next auto-apply ticket (#422) covers locations, lore, notes and
    // edits. Until it lands they stay card-only, even on auto-apply, so a
    // location is not written behind the GM's back.
    const fake = makeFake({
      tables: tablesWithApprovalMode("auto-apply"),
      replies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: JSON.stringify({
                kind: "location",
                name: "The Sunken Kee",
                description: "A drowned keep in the mere.",
              }),
            },
          ],
        },
      ],
    });
    const payloads = await runChat(fake);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "location", state: "pending" });
    expect(
      (saves[0].proposal as Record<string, unknown>).auto,
    ).toBeUndefined();
    expect(
      (proposalEvents(payloads)[0]?.proposal as Record<string, unknown>).auto,
    ).toBeUndefined();
  });

  it("never marks a post draft auto, even on auto-apply, and writes no chat post", async () => {
    const fake = makeFake({
      tables: tablesWithApprovalMode("auto-apply"),
      replies: [{ chunks: ["Here is a draft."], toolCalls: [draftCall()] }],
    });
    const payloads = await runChat(fake);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "post-draft", state: "pending" });
    const saved = saves[0].proposal as Record<string, unknown>;
    expect(saved).toMatchObject({ kind: "post-draft", text: DRAFT_TEXT });
    expect(saved.auto).toBeUndefined();

    const [event] = proposalEvents(payloads);
    expect(
      (event?.proposal as Record<string, unknown> | undefined)?.auto,
    ).toBeUndefined();

    // A draft reaches a composer through the GM's own click, never a
    // write: nothing lands in chat_posts.
    expect(chatPostWrites(fake.calls)).toEqual([]);
  });

  it("never marks a refused proposal auto: there is nothing to apply", async () => {
    const fake = makeFake({
      tables: tablesWithApprovalMode("auto-apply"),
      replies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: JSON.stringify({ kind: "npc", name: "Mara Fenwick" }),
            },
          ],
        },
      ],
    });
    const payloads = await runChat(fake);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "npc", state: "invalid" });
    expect(saves[0].proposal).toMatchObject({ kind: "npc", name: "Mara Fenwick" });
    expect(
      (saves[0].proposal as Record<string, unknown>).auto,
    ).toBeUndefined();

    const [event] = proposalEvents(payloads);
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
    expect(
      (event?.proposal as Record<string, unknown> | undefined)?.auto,
    ).toBeUndefined();
  });
});
