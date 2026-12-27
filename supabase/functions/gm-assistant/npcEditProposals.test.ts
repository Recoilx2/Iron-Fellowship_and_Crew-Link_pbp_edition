/**
 * Server tests for the GM assistant's NPC edit proposals (ticket #418,
 * spec #251): a `propose_campaign_item` call with kind "npc-edit" names
 * an existing NPC and the changed fields. The server checks the shape
 * (the shared check), then reads the NPC filtered by this campaign's
 * linked world with the caller's JWT — an NPC outside this campaign's
 * world, including one in another campaign the same GM runs, reads as
 * not found and the proposal is saved invalid with the problem. A found
 * NPC's proposal is saved pending, enriched with the NPC's id and the
 * changed fields' current values, so the card can preview old beside
 * new and Apply can update the right NPC.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch. The fake database answers PostgREST filters over its
 * rows, so a read that forgot the world filter would return the other
 * campaign's NPC and fail here. What this misses (covered by the live
 * and browser tests): real row-level security, the real upstream and
 * applying the edit.
 */
import * as Y from "yjs";
import { describe, expect, it } from "vitest";

import {
  createGmAssistantHandler,
  type GmAssistantEnv,
  type UpstreamFetch,
} from "./handler";
import { mintRs256, testJwks } from "./testTokens";

const GM_ID = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN_A = "22222222-2222-4222-8222-222222222222";
const CAMPAIGN_B = "22222222-2222-4222-8222-bbbbbbbbbbbb";
const CAMPAIGN_NO_WORLD = "22222222-2222-4222-8222-cccccccccccc";
const WORLD_A = "44444444-4444-4444-8444-aaaaaaaaaaaa";
const WORLD_B = "44444444-4444-4444-8444-bbbbbbbbbbbb";
const CONVERSATION_A = "33333333-3333-4333-8333-aaaaaaaaaaaa";
const CONVERSATION_NO_WORLD = "33333333-3333-4333-8333-cccccccccccc";
const NPC_A = "55555555-5555-4555-8555-aaaaaaaaaaaa";
const NPC_B = "55555555-5555-4555-8555-bbbbbbbbbbbb";
const API_KEY = "sk-test-secret-KEY-abcdef123456";

const OLD_VOICE = "Speaks softly, ends every sentence with a question.";
const OLD_PUBLIC_NOTES = "She ferries travellers across the firth.";
const OLD_GM_NOTES = "She secretly owes the harbourmaster.";

function baseEnv(): GmAssistantEnv {
  return {
    endpoint: "https://llm.test",
    apiKey: API_KEY,
    allowedModels: "",
    contextTokens: "",
    jwtJwks: testJwks(),
    supabaseUrl: "http://api-gw:8000",
    anonKey: "anon-key",
    siteUrl: "https://site.test",
  };
}

function yjsB64(text: string): string {
  const doc = new Y.Doc();
  doc.getText("default").insert(0, text);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}

type Row = Record<string, unknown>;

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" },
      { id: CAMPAIGN_B, world_id: WORLD_B, ruleset_id: "classic" },
      { id: CAMPAIGN_NO_WORLD, world_id: null, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_B, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_NO_WORLD, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_npcs: [
      {
        id: NPC_A,
        world_id: WORLD_A,
        name: "Mira Vale",
        pronouns: "she/her",
        species: "human",
        voice: OLD_VOICE,
        rank: null,
        callsign: null,
      },
      // The same GM's other campaign's NPC: readable by this GM without
      // the world filter, invisible to a read scoped to world A.
      { id: NPC_B, world_id: WORLD_B, name: "Mira Dunmore", voice: "Gruff." },
    ],
    world_notes: [
      { id: "n-pub", world_id: WORLD_A, npc_id: NPC_A, gm_only: false },
      { id: "n-gm", world_id: WORLD_A, npc_id: NPC_A, gm_only: true },
    ],
    world_note_contents: [
      { note_id: "n-pub", content: yjsB64(OLD_PUBLIC_NOTES) },
      { note_id: "n-gm", content: yjsB64(OLD_GM_NOTES) },
    ],
    assistant_conversations: [
      { id: CONVERSATION_A, campaign_id: CAMPAIGN_A },
      { id: CONVERSATION_NO_WORLD, campaign_id: CAMPAIGN_NO_WORLD },
    ],
    assistant_settings: [],
    assistant_messages: [],
  };
}

function matchesFilter(value: unknown, filter: string): boolean {
  const dot = filter.indexOf(".");
  const operator = filter.slice(0, dot);
  const operand = filter.slice(dot + 1);
  const text = value === null || value === undefined ? "" : String(value);
  if (operator === "eq") return text === operand;
  if (operator === "neq") return text !== operand;
  if (operator === "ilike") {
    const needle = operand.replace(/\*/g, "").toLowerCase();
    return text.toLowerCase().includes(needle);
  }
  if (operator === "in") {
    return operand.replace(/^\(|\)$/g, "").split(",").includes(text);
  }
  throw new Error(`fake database: unsupported filter ${filter}`);
}

interface ScriptedCall {
  id?: string;
  name: string;
  arguments: string;
}

interface ScriptedReply {
  chunks?: string[];
  toolCalls?: ScriptedCall[];
}

interface Recorded {
  url: string;
  method: string;
  body: unknown;
}

function makeFake(options: {
  tables?: Record<string, Row[]>;
  replies: ScriptedReply[];
}): { fetchImpl: UpstreamFetch; calls: Recorded[] } {
  const tables = options.tables ?? defaultTables();
  const calls: Recorded[] = [];
  let modelCallCount = 0;
  let proposalSaveCount = 0;
  const fetchImpl: UpstreamFetch = async (input, init = {}) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init.method ?? "GET").toUpperCase();
    let body: unknown;
    try {
      body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    } catch {
      body = init.body;
    }
    calls.push({ url, method, body });
    if (url.includes("/rest/v1/")) {
      const parsed = new URL(url);
      const table = parsed.pathname.split("/rest/v1/")[1];
      if (method === "POST") {
        if (table === "assistant_proposals") {
          proposalSaveCount += 1;
          return Response.json([{ id: `proposal-id-${proposalSaveCount}` }], { status: 201 });
        }
        return Response.json([{ id: "reply-message-id" }], { status: 201 });
      }
      let rows = [...(tables[table] ?? [])];
      for (const [key, value] of parsed.searchParams) {
        if (key === "select" || key === "order" || key === "limit") continue;
        rows = rows.filter((row) => matchesFilter(row[key], value));
      }
      return Response.json(rows);
    }
    if (url.endsWith("/models")) {
      return Response.json({ data: [{ id: "test-chat-model", context_length: 4096 }] });
    }
    if (url.endsWith("/chat/completions")) {
      const reply = options.replies[Math.min(modelCallCount, options.replies.length - 1)];
      modelCallCount += 1;
      const encoder = new TextEncoder();
      const lines: string[] = [];
      for (const chunk of reply.chunks ?? []) {
        lines.push(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`);
      }
      for (const [index, call] of (reply.toolCalls ?? []).entries()) {
        const splitAt = Math.ceil(call.arguments.length / 2);
        const pieces = [call.arguments.slice(0, splitAt), call.arguments.slice(splitAt)];
        pieces.forEach((piece, pieceIndex) => {
          const delta =
            pieceIndex === 0
              ? {
                  index,
                  id: call.id ?? `call-${modelCallCount}-${index}`,
                  type: "function",
                  function: { name: call.name, arguments: piece },
                }
              : { index, function: { arguments: piece } };
          lines.push(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [delta] } }] })}\n\n`);
        });
      }
      lines.push("data: [DONE]\n\n");
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const line of lines) controller.enqueue(encoder.encode(line));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, calls };
}

function chatRequest(conversationId: string, message: string): Request {
  return new Request("http://x/gm-assistant/chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${mintRs256({
        role: "authenticated",
        sub: GM_ID,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ conversationId, message }),
  });
}

/** Every SSE data payload of the response, [DONE] excluded. */
async function readSsePayloads(res: Response): Promise<Array<Record<string, unknown>>> {
  const text = await res.text();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((payload) => payload !== "[DONE]")
    .map((payload) => JSON.parse(payload) as Record<string, unknown>);
}

function proposalSaves(calls: Recorded[]): Array<Record<string, unknown>> {
  return calls
    .filter((call) => call.url.includes("/rest/v1/assistant_proposals") && call.method === "POST")
    .map((call) => call.body as Record<string, unknown>);
}

async function runChat(
  fake: ReturnType<typeof makeFake>,
  conversationId: string,
): Promise<Array<Record<string, unknown>>> {
  const handle = createGmAssistantHandler(baseEnv(), fake.fetchImpl);
  const res = await handle(chatRequest(conversationId, "Edit Mira"));
  expect(res.status).toBe(200);
  return readSsePayloads(res);
}

const editArguments = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    kind: "npc-edit",
    name: "Mira Vale",
    changes: {
      voice: "Gruff and quick.",
      pronouns: "they/them",
      notes: "She now fears the harbourmaster.",
      gmNotes: "She owes the harbourmaster far more than she says.",
    },
    ...overrides,
  });

describe("gm assistant NPC edit proposals (#418)", () => {
  it("saves a valid edit pending, enriched with the NPC's id and current values", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: ["Here is the edit."],
          toolCalls: [{ id: "call-1", name: "propose_campaign_item", arguments: editArguments() }],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The NPC read is scoped to this campaign's world and the exact name.
    const npcRead = fake.calls.find((call) => call.url.includes("/rest/v1/world_npcs"));
    expect(npcRead?.url).toContain(`world_id=eq.${WORLD_A}`);
    expect(npcRead?.url).toContain(`name=eq.${encodeURIComponent("Mira Vale")}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      message_id: "reply-message-id",
      kind: "npc-edit",
      state: "pending",
      problem: null,
    });
    const saved = saves[0].proposal as Record<string, unknown>;
    expect(saved).toMatchObject({
      kind: "npc-edit",
      name: "Mira Vale",
      npcId: NPC_A,
      changes: {
        voice: "Gruff and quick.",
        pronouns: "they/them",
        notes: "She now fears the harbourmaster.",
        gmNotes: "She owes the harbourmaster far more than she says.",
      },
    });
    // The current values are the changed fields' old values: the row's
    // columns and the notes' saved text.
    const current = saved.current as Record<string, unknown>;
    expect(current.voice).toBe(OLD_VOICE);
    expect(current.pronouns).toBe("she/her");
    expect(String(current.notes)).toContain(OLD_PUBLIC_NOTES);
    expect(String(current.gmNotes)).toContain(OLD_GM_NOTES);
    expect(Object.keys(current).sort()).toEqual(["gmNotes", "notes", "pronouns", "voice"]);

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({
      type: "proposal",
      proposalId: "proposal-id-1",
      messageId: "reply-message-id",
      kind: "npc-edit",
      state: "pending",
    });
    expect(event?.problem).toBeUndefined();
  });

  it("saves an edit naming another campaign's NPC (same GM) invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: editArguments({ name: "Mira Dunmore" }),
            },
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The read still carries this campaign's world filter: without it
    // the other campaign's NPC would have been found.
    const npcRead = fake.calls.find((call) => call.url.includes("/rest/v1/world_npcs"));
    expect(npcRead?.url).toContain(`world_id=eq.${WORLD_A}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    const problem = String(saves[0].problem ?? "");
    expect(problem).toContain("Mira Dunmore");
    expect(problem.toLowerCase()).toContain("world");

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "npc-edit", state: "invalid" });
    expect(String(event?.problem)).toContain("Mira Dunmore");
  });

  it("saves an edit in a campaign with no linked world invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [{ id: "call-1", name: "propose_campaign_item", arguments: editArguments() }],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_NO_WORLD);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "").toLowerCase()).toContain("world");
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
  });

  it("saves an edit whose changes name no known field invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: JSON.stringify({
                kind: "npc-edit",
                name: "Mira Vale",
                changes: { hatSize: 42 },
              }),
            },
          ],
        },
      ],
    });
    await runChat(fake, CONVERSATION_A);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "")).toMatch(/field/);
  });
});
