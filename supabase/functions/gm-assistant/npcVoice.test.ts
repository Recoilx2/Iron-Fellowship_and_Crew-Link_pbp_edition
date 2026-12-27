/**
 * Server tests for NPC voice in the GM assistant (ticket #403, spec
 * #251): the voice the GM recorded on a world NPC (ticket #360) reaches
 * the stand-in model wherever the assistant meets that NPC — a fetched
 * NPC's voice rides the get tool's result into the next model call, a
 * pinned NPC's voice is a line in the context sent to the model — and
 * the get tool's own description tells the model to write that NPC's
 * lines in that voice. An NPC with no voice sends no voice line
 * anywhere, empty or otherwise.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch, as in readTools.test.ts. The fake database answers
 * PostgREST filters over its rows, so a read that forgot the campaign or
 * world filter would return another campaign's rows and fail here. What
 * this catches: the voice text in the next model call, the voice line in
 * the pinned context message, the description guidance, and that a
 * voiceless NPC adds no empty line. What it misses (covered by the live
 * tests): real row-level security and the real upstream.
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
const WORLD_A = "44444444-4444-4444-8444-aaaaaaaaaaaa";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const NPC_VOICED = "55555555-5555-4555-8555-aaaaaaaaaaaa";
const NPC_PLAIN = "55555555-5555-4555-8555-cccccccccccc";
const VOICE_TEXT = "Speaks softly, ends every sentence with a question.";
const API_KEY = "sk-test-secret-KEY-abcdef123456";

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
    campaigns: [{ id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" }],
    campaign_members: [{ campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" }],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_npcs: [
      {
        id: NPC_VOICED,
        world_id: WORLD_A,
        name: "Mira Vale",
        pronouns: "she/her",
        species: "human",
        voice: VOICE_TEXT,
        rank: null,
        callsign: null,
      },
      {
        id: NPC_PLAIN,
        world_id: WORLD_A,
        name: "Brokk Stonehand",
        pronouns: "he/him",
        species: null,
        voice: null,
        rank: null,
        callsign: null,
      },
    ],
    world_npc_gm_details: [],
    world_locations: [],
    world_lore: [],
    world_notes: [
      { id: "n-voiced", world_id: WORLD_A, npc_id: NPC_VOICED, gm_only: false },
      { id: "n-plain", world_id: WORLD_A, npc_id: NPC_PLAIN, gm_only: false },
    ],
    world_note_contents: [
      { note_id: "n-voiced", content: yjsB64("She ferries travellers across the firth.") },
      { note_id: "n-plain", content: yjsB64("Deaf as a post.") },
    ],
    campaign_notes: [],
    campaign_note_contents: [],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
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
  authorization: string | null;
  apikey: string | null;
  body: unknown;
}

interface ModelCall {
  messages: Array<{ role: string; content: string; tool_call_id?: string }>;
  tools?: Array<{ function: { name: string; description: string } }>;
}

function makeFake(options: {
  tables?: Record<string, Row[]>;
  replies: ScriptedReply[];
}): {
  fetchImpl: UpstreamFetch;
  calls: Recorded[];
  modelCalls: () => ModelCall[];
} {
  const tables = options.tables ?? defaultTables();
  const calls: Recorded[] = [];
  let modelCallCount = 0;
  const fetchImpl: UpstreamFetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init.headers);
    const method = (init.method ?? "GET").toUpperCase();
    let body: unknown;
    try {
      body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    } catch {
      body = init.body;
    }
    calls.push({
      url,
      method,
      authorization: headers.get("authorization"),
      apikey: headers.get("apikey"),
      body,
    });
    if (url.includes("/rest/v1/")) {
      const parsed = new URL(url);
      const table = parsed.pathname.split("/rest/v1/")[1];
      if (method === "POST") return Response.json([{ id: "new-message-id" }], { status: 201 });
      let rows = [...(tables[table] ?? [])];
      for (const [key, value] of parsed.searchParams) {
        if (key === "select" || key === "order" || key === "limit") continue;
        rows = rows.filter((row) => matchesFilter(row[key], value));
      }
      const order = parsed.searchParams.get("order");
      if (order) {
        const [column, direction] = order.split(",")[0].split(".");
        rows.sort((a, b) =>
          String(a[column] ?? "").localeCompare(String(b[column] ?? "")) *
          (direction === "desc" ? -1 : 1),
        );
      }
      const limit = Number(parsed.searchParams.get("limit"));
      if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit);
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
  return {
    fetchImpl,
    calls,
    modelCalls: () =>
      calls
        .filter((call) => call.url.endsWith("/chat/completions"))
        .map((call) => call.body as ModelCall),
  };
}

function chatRequest(message: string): Request {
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
    body: JSON.stringify({ conversationId: CONVERSATION_ID, message }),
  });
}

function replyText(sse: string): string {
  return sse
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((payload) => payload !== "[DONE]")
    .map((payload) => (JSON.parse(payload) as { content?: string }).content ?? "")
    .join("");
}

function toolResultsOf(modelCall: ModelCall): string[] {
  return modelCall.messages.filter((message) => message.role === "tool").map((message) => message.content);
}

function pinnedContextOf(modelCall: ModelCall): string {
  const pinned = modelCall.messages.find((message) =>
    message.content.startsWith("Campaign context chosen by the GM"),
  );
  return pinned?.content ?? "";
}

async function runChat(fake: ReturnType<typeof makeFake>, message: string): Promise<string> {
  const handle = createGmAssistantHandler(baseEnv(), fake.fetchImpl);
  const res = await handle(chatRequest(message));
  expect(res.status).toBe(200);
  return replyText(await res.text());
}

function tablesPinning(npcId: string): Record<string, Row[]> {
  const tables = defaultTables();
  tables.assistant_settings = [
    {
      campaign_id: CAMPAIGN_A,
      gm_id: GM_ID,
      model: null,
      context: {
        includeOutline: false,
        lore: [],
        npcs: [{ id: npcId, includeGmParts: false }],
        locations: [],
        notes: [],
        channels: [],
      },
    },
  ];
  return tables;
}

describe("gm assistant NPC voice", () => {
  it("a fetched NPC's voice reaches the next model call", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "get_campaign_item",
              arguments: JSON.stringify({ kind: "npc", id: NPC_VOICED }),
            },
          ],
        },
        { chunks: ["Mira Vale is a ferrywoman."] },
      ],
    });
    await runChat(fake, "Tell me about Mira");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    // The get result, carrying the NPC's recorded voice, is in the next
    // model call's messages.
    const results = toolResultsOf(modelCalls[1]).join("\n");
    expect(results).toContain("Mira Vale");
    expect(results).toContain(VOICE_TEXT);
  });

  it("a pinned NPC's voice is in the context sent to the model", async () => {
    const fake = makeFake({
      tables: tablesPinning(NPC_VOICED),
      replies: [{ chunks: ["ok"] }],
    });
    await runChat(fake, "What does Mira want?");

    const [request] = fake.modelCalls();
    const pinned = pinnedContextOf(request);
    expect(pinned).toContain("NPC: Mira Vale");
    expect(pinned).toContain(`Voice: ${VOICE_TEXT}`);
    expect(pinned).toContain("She ferries travellers across the firth.");
  });

  it("an NPC without a voice sends no voice line", async () => {
    // Pinned: the NPC's section is there (its note text proves it), but
    // no voice line, empty or otherwise.
    const pinnedFake = makeFake({
      tables: tablesPinning(NPC_PLAIN),
      replies: [{ chunks: ["ok"] }],
    });
    await runChat(pinnedFake, "What does Brokk want?");

    const pinned = pinnedContextOf(pinnedFake.modelCalls()[0]);
    expect(pinned).toContain("NPC: Brokk Stonehand");
    expect(pinned).toContain("Deaf as a post.");
    expect(pinned).not.toMatch(/voice/i);

    // Fetched: the get result names the NPC and carries no voice.
    const fetchedFake = makeFake({
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "get_campaign_item",
              arguments: JSON.stringify({ kind: "npc", id: NPC_PLAIN }),
            },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    await runChat(fetchedFake, "Tell me about Brokk");

    const results = toolResultsOf(fetchedFake.modelCalls()[1]).join("\n");
    expect(results).toContain("Brokk Stonehand");
    expect(results).not.toMatch(/voice/i);
  });

  it("the get tool's description tells the model to write an NPC's lines in its voice", async () => {
    const fake = makeFake({ replies: [{ chunks: ["Hello"] }] });
    await runChat(fake, "Who is Mira?");

    const [request] = fake.modelCalls();
    const getTool = (request.tools ?? []).find(
      (tool) => tool.function.name === "get_campaign_item",
    );
    expect(getTool).toBeDefined();
    expect(getTool?.function.description).toMatch(/voice/i);
    expect(getTool?.function.description).toMatch(/write/i);
  });
});
