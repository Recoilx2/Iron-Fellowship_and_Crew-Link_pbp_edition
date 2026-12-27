/**
 * Server tests for the GM assistant's plot steps and random tables
 * (ticket #404, spec #251): the model reads the campaign world's plot
 * steps itself, in order with their done flags, reads a random table's
 * rows and ranges, and rolls the table's die for prep — the roll
 * reaching only the model, never posted to chat.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch, as in readTools.test.ts and npcVoice.test.ts. The
 * fake database answers PostgREST filters over its rows, so a read that
 * forgot the world filter would return another world's rows and fail
 * here. What this catches: the steps in order with done flags, the
 * table's rows and ranges, a seeded roll landing on the matching row,
 * the GM seeing tables not shared with players, scoping to this
 * campaign's world, and that a roll writes no chat post. What it
 * misses (covered by the live tests): real row-level security and the
 * real upstream.
 */
import { describe, expect, it, vi } from "vitest";

import {
  createGmAssistantHandler,
  type GmAssistantEnv,
  type UpstreamFetch,
} from "./handler";
import { mintRs256, testJwks } from "./testTokens";

const GM_ID = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN_A = "22222222-2222-4222-8222-222222222222";
const WORLD_A = "44444444-4444-4444-8444-aaaaaaaaaaaa";
const WORLD_B = "44444444-4444-4444-8444-bbbbbbbbbbbb";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const TABLE_A = "99999999-9999-4999-8999-aaaaaaaaaaaa";
const TABLE_B = "99999999-9999-4999-8999-bbbbbbbbbbbb";
const TABLE_GAP = "99999999-9999-4999-8999-cccccccccccc";
const TABLE_D100 = "99999999-9999-4999-8999-dddddddddddd";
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

type Row = Record<string, unknown>;

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" },
      { id: "22222222-2222-4222-8222-bbbbbbbbbbbb", world_id: WORLD_B, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: "22222222-2222-4222-8222-bbbbbbbbbbbb", user_id: GM_ID, role: "gm" },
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
    // Stored out of order on purpose: the tool must return them in
    // sort_order, not in storage order.
    world_plot_steps: [
      {
        id: "p2",
        world_id: WORLD_A,
        title: "Mira's debt comes due",
        summary: "The harbourmaster calls in her marker.",
        details: "GM only: she plans to pay with the bell.",
        sort_order: 1,
        done: false,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "p0",
        world_id: WORLD_A,
        title: "The ferry frays",
        summary: "Rope and tempers shorten.",
        details: "GM only: the fraying is sabotage.",
        sort_order: 0,
        done: true,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "p1",
        world_id: WORLD_A,
        title: "The drowned bell rings",
        summary: "Every boat answers it.",
        details: "GM only: it is not the bell.",
        sort_order: 2,
        done: false,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "p-other",
        world_id: WORLD_B,
        title: "The other world's step",
        summary: "Nothing to do with this campaign.",
        details: "GM only: other world.",
        sort_order: 0,
        done: false,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
    ],
    world_random_tables: [
      {
        id: TABLE_A,
        world_id: WORLD_A,
        name: "Firth encounters",
        // Not shared with players: the GM must still see and roll it.
        shared_with_players: false,
        die_size: 6,
        rows: [
          { low: 1, high: 2, result: "A gull steals the bait" },
          { low: 3, high: 4, result: "A rival ferry appears" },
          { low: 5, high: 6, result: "The fog lifts" },
        ],
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: TABLE_B,
        world_id: WORLD_B,
        name: "The other world's table",
        shared_with_players: true,
        die_size: 6,
        rows: [{ low: 1, high: 6, result: "Nothing here" }],
        created_at: "2027-01-02T00:00:00Z",
        updated_at: "2027-01-02T00:00:00Z",
      },
      {
        // A gap at 3: the shared range check refuses this table.
        id: TABLE_GAP,
        world_id: WORLD_A,
        name: "Broken omens",
        shared_with_players: true,
        die_size: 6,
        rows: [
          { low: 1, high: 2, result: "A small omen" },
          { low: 4, high: 6, result: "A great omen" },
        ],
        created_at: "2027-01-03T00:00:00Z",
        updated_at: "2027-01-03T00:00:00Z",
      },
      {
        // No die size set: the default d100.
        id: TABLE_D100,
        world_id: WORLD_A,
        name: "Wide omens",
        shared_with_players: true,
        die_size: null,
        rows: [
          { low: 1, high: 50, result: "A small omen" },
          { low: 51, high: 100, result: "A great omen" },
        ],
        created_at: "2027-01-04T00:00:00Z",
        updated_at: "2027-01-04T00:00:00Z",
      },
    ],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
    assistant_settings: [],
    assistant_messages: [],
    chat_posts: [],
    chat_rolls: [],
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

describe("gm assistant plot steps and random tables", () => {
  it("plot steps reach the model in order with done flags", async () => {
    const fake = makeFake({
      replies: [
        { toolCalls: [{ id: "c1", name: "list_plot_steps", arguments: "{}" }] },
        { chunks: ["Here is where the story stands."] },
      ],
    });
    const { authorization } = await runChat(fake, "Where does the story stand?");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const result = toolResultsOf(modelCalls[1]).join("\n");
    // In sort_order, not storage order, each with its done flag and
    // GM-only details.
    const first = result.indexOf("The ferry frays");
    const second = result.indexOf("Mira's debt comes due");
    const third = result.indexOf("The drowned bell rings");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    expect(result).toContain('"done":true');
    expect(result).toContain('"done":false');
    expect(result).toContain("GM only: the fraying is sabotage.");
    // Nothing from the other world.
    expect(result).not.toContain("The other world's step");

    // The read carried the GM's JWT and named this campaign's world.
    const read = fake.calls.find((call) => call.url.includes("/rest/v1/world_plot_steps?"));
    expect(read).toBeDefined();
    expect(read?.authorization).toBe(authorization);
    expect(new URL(read?.url ?? "http://x").searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
  });

  it("a random table's rows and ranges reach the model, and the GM sees tables not shared with players", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "get_random_table", arguments: "{}" },
            { id: "c2", name: "get_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
            { id: "c3", name: "get_random_table", arguments: JSON.stringify({ id: TABLE_B }) },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    const { authorization } = await runChat(fake, "What could happen on the firth?");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const results = toolResultsOf(modelCalls[1]);
    expect(results).toHaveLength(3);
    const [list, own, other] = results;
    // The list names this world's tables, including one not shared with
    // players (the shared filter is a player-only rule), and never the
    // other world's.
    expect(list).toContain("Firth encounters");
    expect(list).toContain(TABLE_A);
    expect(list).not.toContain("The other world's table");
    // The get returns the table's rows and ranges.
    expect(own).toContain("Firth encounters");
    expect(own).toContain("A gull steals the bait");
    expect(own).toContain("A rival ferry appears");
    expect(own).toContain("The fog lifts");
    expect(own).toContain('"low":1');
    expect(own).toContain('"high":2');
    expect(own).toContain('"die_size":6');
    // The other world's table id reads as not found.
    expect(other.toLowerCase()).toContain("not found");
    expect(other).not.toContain("Nothing here");

    // Every random-table read named this campaign's world and carried
    // the GM's JWT.
    const reads = fake.calls.filter((call) => call.url.includes("/rest/v1/world_random_tables?"));
    expect(reads.length).toBeGreaterThanOrEqual(3);
    for (const call of reads) {
      expect(call.authorization).toBe(authorization);
      expect(new URL(call.url).searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
    }
  });

  it("a seeded roll returns the matching row", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
            ],
          },
          { chunks: ["The firth answers."] },
        ],
      });
      const { authorization } = await runChat(fake, "Roll on the firth encounters table");

      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      // 0.5 on a d6 rolls 4, which lands on the 3-4 row.
      expect(result).toContain('"roll":4');
      expect(result).toContain('"die":6');
      expect(result).toContain("A rival ferry appears");
      expect(result).toContain("Firth encounters");
      expect(result).toContain('"low":3');
      expect(result).toContain('"high":4');

      // The roll's read named this campaign's world and carried the GM's JWT.
      const read = fake.calls.find((call) => call.url.includes("/rest/v1/world_random_tables?"));
      expect(read?.authorization).toBe(authorization);
      expect(new URL(read?.url ?? "http://x").searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
    } finally {
      random.mockRestore();
    }
  });

  it("a roll writes no chat post", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
            ],
          },
          { chunks: ["Rolled."] },
        ],
      });
      await runChat(fake, "Roll for an encounter");

      // The roll happened (0.99 on a d6 rolls 6, the 5-6 row) ...
      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      expect(result).toContain('"roll":6');
      expect(result).toContain("The fog lifts");
      // ... and nothing was posted to the campaign's chat.
      const chatWrites = fake.calls.filter(
        (call) =>
          call.method === "POST" &&
          (call.url.includes("/rest/v1/chat_posts") || call.url.includes("/rest/v1/chat_rolls")),
      );
      expect(chatWrites).toEqual([]);
    } finally {
      random.mockRestore();
    }
  });

  it("answers bad arguments and another world's table id with an error result and keeps going", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "list_plot_steps", arguments: "{not json" },
            { id: "c2", name: "get_random_table", arguments: JSON.stringify({ id: "not-a-uuid" }) },
            { id: "c3", name: "roll_random_table", arguments: JSON.stringify({}) },
            { id: "c4", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_B }) },
          ],
        },
        { chunks: ["Sorry."] },
      ],
    });
    const { text } = await runChat(fake, "Roll things");
    expect(text).toBe("Sorry.");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const results = toolResultsOf(modelCalls[1]);
    expect(results).toHaveLength(4);
    // Malformed arguments, a bad id and a missing id answer with an
    // error result and the loop keeps going.
    for (const result of results.slice(0, 3)) expect(result.toLowerCase()).toContain("error");
    // The other world's table reads as not found, none of its rows.
    expect(results[3].toLowerCase()).toContain("not found");
    expect(results[3]).not.toContain("Nothing here");
  });

  it("refuses to roll a table whose ranges have a gap, naming the problem", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_GAP }) },
            ],
          },
          { chunks: ["Cannot roll that."] },
        ],
      });
      await runChat(fake, "Roll on the broken omens");

      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      expect(result.toLowerCase()).toContain("error");
      expect(result).toContain("Gap in ranges");
      expect(result).not.toContain('"roll"');
    } finally {
      random.mockRestore();
    }
  });

  it("rolls the default d100 when the table sets no die size", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.75);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_D100 }) },
            ],
          },
          { chunks: ["The omens answer."] },
        ],
      });
      await runChat(fake, "Roll on the wide omens");

      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      // 0.75 on the default d100 rolls 76, inside the 51-100 row.
      expect(result).toContain('"die":100');
      expect(result).toContain('"roll":76');
      expect(result).toContain("A great omen");
    } finally {
      random.mockRestore();
    }
  });

  it("answers all three tools with 'no world linked' for a campaign with no world", async () => {
    const tables = defaultTables();
    tables.campaigns = [
      { id: CAMPAIGN_A, world_id: null, ruleset_id: "classic" },
      tables.campaigns[1],
    ];
    const fake = makeFake({
      tables,
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "list_plot_steps", arguments: "{}" },
            { id: "c2", name: "get_random_table", arguments: "{}" },
            { id: "c3", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    await runChat(fake, "What is happening?");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const results = toolResultsOf(modelCalls[1]);
    expect(results).toHaveLength(3);
    for (const result of results) expect(result.toLowerCase()).toContain("no world linked");
    // No world table was queried at all.
    expect(
      fake.calls.some(
        (call) =>
          call.url.includes("/rest/v1/world_plot_steps?") ||
          call.url.includes("/rest/v1/world_random_tables?"),
      ),
    ).toBe(false);
  });
});
