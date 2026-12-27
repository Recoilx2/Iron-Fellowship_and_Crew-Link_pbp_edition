/**
 * Server tests for the GM assistant's read tools (ticket #402, spec
 * #251): the model looks up the campaign's NPCs, locations, lore and
 * notes itself, through a tool loop, instead of only seeing what the GM
 * pinned.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch. The fake database answers PostgREST filters (`eq`,
 * `neq`, `ilike`, `in`, `limit`) over its rows, so a read that forgot a
 * campaign or world filter would return another campaign's rows and
 * fail here. What this catches: the offered tools, the loop feeding a
 * result into the next model call, scoping to this campaign and its
 * world, the caller's JWT on every read, and pinned context. What it
 * misses (covered by the live tests): real row-level security and the
 * real upstream.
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
const WORLD_A = "44444444-4444-4444-8444-aaaaaaaaaaaa";
const WORLD_B = "44444444-4444-4444-8444-bbbbbbbbbbbb";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const NPC_A = "55555555-5555-4555-8555-aaaaaaaaaaaa";
const NPC_B = "55555555-5555-4555-8555-bbbbbbbbbbbb";
const LOCATION_A = "66666666-6666-4666-8666-aaaaaaaaaaaa";
const LORE_A = "77777777-7777-4777-8777-aaaaaaaaaaaa";
const NOTE_A = "88888888-8888-4888-8888-aaaaaaaaaaaa";
const NOTE_B = "88888888-8888-4888-8888-bbbbbbbbbbbb";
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
    campaigns: [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" },
      { id: CAMPAIGN_B, world_id: WORLD_B, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_B, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_npcs: [
      {
        id: NPC_A,
        world_id: WORLD_A,
        name: "Mira Vale",
        pronouns: "she/her",
        species: "human",
        voice: "Speaks softly, ends every sentence with a question.",
        rank: null,
        callsign: null,
      },
      { id: NPC_B, world_id: WORLD_B, name: "Mira Dunmore", voice: "Gruff." },
    ],
    world_npc_gm_details: [
      { npc_id: NPC_A, goal: "Find the lost bell", role: "ferrywoman" },
      { npc_id: NPC_B, goal: "Rob the other campaign" },
    ],
    world_locations: [
      { id: LOCATION_A, world_id: WORLD_A, name: "Gull Landing", type: "village" },
    ],
    world_lore: [
      { id: LORE_A, world_id: WORLD_A, name: "The Drowned Bell", tags: ["legend"] },
    ],
    world_notes: [
      { id: "n-pub", world_id: WORLD_A, npc_id: NPC_A, gm_only: false },
      { id: "n-gm", world_id: WORLD_A, npc_id: NPC_A, gm_only: true },
    ],
    world_note_contents: [
      { note_id: "n-pub", content: yjsB64("She ferries travellers across the firth.") },
      { note_id: "n-gm", content: yjsB64("She secretly owes the harbourmaster.") },
    ],
    campaign_notes: [
      { id: NOTE_A, campaign_id: CAMPAIGN_A, title: "Mira's trouble", kind: "note", shared: false },
      { id: NOTE_B, campaign_id: CAMPAIGN_B, title: "Mira in the other game", kind: "note", shared: false },
    ],
    campaign_note_contents: [
      { note_id: NOTE_A, content: yjsB64("Mira has a debt to settle.") },
      { note_id: NOTE_B, content: yjsB64("Campaign B only.") },
    ],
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

function makeFake(options: {
  tables?: Record<string, Row[]>;
  replies: ScriptedReply[];
}): {
  fetchImpl: UpstreamFetch;
  calls: Recorded[];
  modelCalls: () => Array<{
    messages: Array<{ role: string; content: string; tool_call_id?: string }>;
    tools?: Array<{ function: { name: string; description: string } }>;
  }>;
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
        .map((call) => call.body as ReturnType<ReturnType<typeof makeFake>["modelCalls"]>[number]),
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

function savedAssistantReplies(calls: Recorded[]): unknown[] {
  return calls
    .filter(
      (call) =>
        call.url.includes("assistant_messages") &&
        call.method === "POST" &&
        (call.body as { role?: string }).role === "assistant",
    )
    .map((call) => call.body);
}

function toolResultsOf(modelCall: ReturnType<ReturnType<typeof makeFake>["modelCalls"]>[number]): string[] {
  return modelCall.messages.filter((message) => message.role === "tool").map((message) => message.content);
}

async function runChat(
  fake: ReturnType<typeof makeFake>,
  message: string,
): Promise<{ authorization: string | null; text: string }> {
  const handle = createGmAssistantHandler(baseEnv(), fake.fetchImpl);
  const request = chatRequest(message);
  const authorization = request.headers.get("Authorization");
  const res = await handle(request);
  expect(res.status).toBe(200);
  return { authorization, text: replyText(await res.text()) };
}

describe("gm assistant read tools", () => {
  it("lists the search and get tools in the request to the model", async () => {
    const fake = makeFake({ replies: [{ chunks: ["Hello"] }] });
    await runChat(fake, "Who is Mira?");

    const [request] = fake.modelCalls();
    const names = (request.tools ?? []).map((tool) => tool.function.name);
    expect(names).toEqual([
      "search_campaign",
      "get_campaign_item",
      "list_plot_steps",
      "get_random_table",
      "roll_random_table",
    ]);
    for (const tool of request.tools ?? []) {
      expect(tool.function.description.length).toBeGreaterThan(20);
    }
    expect((request as unknown as { parallel_tool_calls: boolean }).parallel_tool_calls).toBe(true);
    expect(request.messages[0].content.toLowerCase()).toContain("look");
  });

  it("feeds a scripted search then get into the next model call and saves the reply", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: ["Let me look. "],
          toolCalls: [
            { id: "c1", name: "search_campaign", arguments: JSON.stringify({ kind: "npc", query: "mira" }) },
          ],
        },
        { toolCalls: [{ id: "c2", name: "get_campaign_item", arguments: JSON.stringify({ kind: "npc", id: NPC_A }) }] },
        { chunks: ["Mira Vale is a ferrywoman."] },
      ],
    });
    const { text } = await runChat(fake, "Tell me about Mira");

    expect(text).toBe("Let me look. Mira Vale is a ferrywoman.");
    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(3);

    // The search result reaches the second model call: this campaign's
    // Mira, by id, and nothing from the other campaign.
    const searchResult = toolResultsOf(modelCalls[1]).join("\n");
    expect(searchResult).toContain("Mira Vale");
    expect(searchResult).toContain(NPC_A);
    expect(searchResult).not.toContain("Dunmore");

    // The get result reaches the third: the NPC's details, including the
    // GM-only ones and both kinds of note text.
    const details = toolResultsOf(modelCalls[2]).join("\n");
    expect(details).toContain("Mira Vale");
    expect(details).toContain("Speaks softly");
    expect(details).toContain("Find the lost bell");
    expect(details).toContain("She ferries travellers across the firth.");
    expect(details).toContain("She secretly owes the harbourmaster.");
    // The call and its result are paired in the messages.
    const assistantTurn = modelCalls[2].messages.find((message) => "tool_calls" in message);
    expect(assistantTurn).toBeDefined();

    expect(savedAssistantReplies(fake.calls)).toEqual([
      expect.objectContaining({
        conversation_id: CONVERSATION_ID,
        role: "assistant",
        content: "Let me look. Mira Vale is a ferrywoman.",
        stopped_partway: false,
      }),
    ]);
  });

  it("reads with the GM's JWT and scopes every read to this campaign and its world", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "search_campaign", arguments: JSON.stringify({ kind: "npc", query: "mira" }) },
            { id: "c2", name: "search_campaign", arguments: JSON.stringify({ kind: "note", query: "mira" }) },
            { id: "c3", name: "get_campaign_item", arguments: JSON.stringify({ kind: "npc", id: NPC_B }) },
            { id: "c4", name: "get_campaign_item", arguments: JSON.stringify({ kind: "note", id: NOTE_B }) },
            { id: "c5", name: "get_campaign_item", arguments: JSON.stringify({ kind: "note", id: NOTE_A }) },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    const { authorization } = await runChat(fake, "Find Mira");

    const results = toolResultsOf(fake.modelCalls()[1]);
    expect(results).toHaveLength(5);
    const [npcSearch, noteSearch, otherNpc, otherNote, ownNote] = results;
    expect(npcSearch).toContain("Mira Vale");
    expect(npcSearch).not.toContain("Dunmore");
    expect(noteSearch).toContain("Mira's trouble");
    expect(noteSearch).not.toContain("other game");
    // A get on the other campaign's NPC or note comes back empty: not
    // found, none of its details.
    expect(otherNpc.toLowerCase()).toContain("not found");
    expect(otherNpc).not.toContain("Rob the other campaign");
    expect(otherNote.toLowerCase()).toContain("not found");
    expect(otherNote).not.toContain("Campaign B only");
    expect(ownNote).toContain("Mira has a debt to settle.");

    // Every read carried the GM's own token and the anon key, and each
    // world or note read named this campaign's ids in its filters.
    const rest = fake.calls.filter((call) => call.url.includes("/rest/v1/"));
    for (const call of rest) {
      expect(call.authorization).toBe(authorization);
      expect(call.apikey).toBe("anon-key");
    }
    const worldReads = rest.filter((call) => /\/rest\/v1\/world_(npcs|locations|lore)\?/.test(call.url));
    expect(worldReads.length).toBeGreaterThan(0);
    for (const call of worldReads) {
      expect(new URL(call.url).searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
    }
    const noteReads = rest.filter((call) => /\/rest\/v1\/campaign_notes\?/.test(call.url));
    expect(noteReads.length).toBeGreaterThan(0);
    for (const call of noteReads) {
      expect(new URL(call.url).searchParams.get("campaign_id")).toBe(`eq.${CAMPAIGN_A}`);
    }
    // The key goes upstream only.
    for (const call of fake.calls.filter((c) => c.url.includes("/rest/v1/"))) {
      expect(call.authorization).not.toContain(API_KEY);
    }
  });

  it("still sends the GM's pinned v1 context, beside the tools", async () => {
    const tables = defaultTables();
    tables.assistant_settings = [
      {
        campaign_id: CAMPAIGN_A,
        gm_id: GM_ID,
        model: null,
        context: {
          includeOutline: false,
          lore: [],
          npcs: [{ id: NPC_A, includeGmParts: false }],
          locations: [],
          notes: [],
          channels: [],
        },
      },
    ];
    const fake = makeFake({ tables, replies: [{ chunks: ["ok"] }] });
    await runChat(fake, "What does Mira want?");

    const [request] = fake.modelCalls();
    const pinned = request.messages.find((message) =>
      message.content.startsWith("Campaign context chosen by the GM"),
    );
    expect(pinned?.content).toContain("NPC: Mira Vale");
    expect(pinned?.content).toContain("She ferries travellers across the firth.");
    // GM-only parts were not ticked, so they stay out.
    expect(pinned?.content).not.toContain("harbourmaster");
    expect((request.tools ?? []).map((tool) => tool.function.name)).toContain("search_campaign");
  });

  it("answers world kinds with 'no world linked' for a campaign with no world, notes still work", async () => {
    const tables = defaultTables();
    tables.campaigns = [{ id: CAMPAIGN_A, world_id: null, ruleset_id: "classic" }, tables.campaigns[1]];
    const fake = makeFake({
      tables,
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "search_campaign", arguments: JSON.stringify({ kind: "npc", query: "mira" }) },
            { id: "c2", name: "get_campaign_item", arguments: JSON.stringify({ kind: "lore", id: LORE_A }) },
            { id: "c3", name: "search_campaign", arguments: JSON.stringify({ kind: "note", query: "mira" }) },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    await runChat(fake, "Find Mira");

    const [npcSearch, loreGet, noteSearch] = toolResultsOf(fake.modelCalls()[1]);
    expect(npcSearch.toLowerCase()).toContain("no world linked");
    expect(loreGet.toLowerCase()).toContain("no world linked");
    expect(noteSearch).toContain("Mira's trouble");
    // No world item was queried at all.
    expect(fake.calls.some((call) => /\/rest\/v1\/world_(npcs|locations|lore)\?/.test(call.url))).toBe(false);
  });

  it("answers bad tool arguments with an error result and keeps going", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "search_campaign", arguments: "{not json" },
            { id: "c2", name: "search_campaign", arguments: JSON.stringify({ kind: "spaceship" }) },
            { id: "c3", name: "get_campaign_item", arguments: JSON.stringify({ kind: "npc", id: "not-a-uuid" }) },
          ],
        },
        { chunks: ["Sorry."] },
      ],
    });
    const { text } = await runChat(fake, "Find things");
    expect(text).toBe("Sorry.");
    const results = toolResultsOf(fake.modelCalls()[1]);
    expect(results).toHaveLength(3);
    for (const result of results) expect(result.toLowerCase()).toContain("error");
  });

  it("keeps the reads of a plain-text query to a name match and escapes wildcards", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "search_campaign", arguments: JSON.stringify({ kind: "location", query: "gull*,(x)%" }) },
          ],
        },
        { chunks: ["none"] },
      ],
    });
    await runChat(fake, "Where?");
    const read = fake.calls.find((call) => /\/rest\/v1\/world_locations\?/.test(call.url));
    const name = new URL(read?.url ?? "http://x").searchParams.get("name");
    expect(name).toBe("ilike.*gull,(x)*");
  });
});
