/**
 * Server tests for the GM assistant's post drafts (ticket #409, spec
 * #251): a `draft_channel_post` call names one of this campaign's
 * channels and the post text. The server checks the shape (the shared
 * check), then reads the channel filtered by this campaign and the
 * exact name, with the caller's JWT, so a channel outside this
 * campaign — including one in another campaign the same GM runs —
 * reads as not found and the draft is saved invalid with the problem.
 * A found channel's draft is saved pending on the reply, enriched with
 * the channel's id, so the card can name the channel and Send to
 * composer can fill that channel's composer. Nothing here ever writes
 * a chat post: the draft tool saves a proposal and streams its event,
 * and the GM's own click is the only thing that puts text in a
 * composer.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch. The fake database answers PostgREST filters over its
 * rows, so a read that forgot the campaign filter would return the
 * other campaign's channel and fail here. What this misses (covered by
 * the live and browser tests): real row-level security, the real
 * upstream and the composer fill.
 */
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
const CONVERSATION_A = "33333333-3333-4333-8333-aaaaaaaaaaaa";
const CHANNEL_A_IC = "55555555-5555-4555-8555-aaaaaaaaaaaa";
const CHANNEL_A_OOC = "55555555-5555-4555-8555-bbbbbbbbbbbb";
const CHANNEL_A_OOC_DUP = "55555555-5555-4555-8555-cccccccccccc";
const CHANNEL_B_ONLY = "55555555-5555-4555-8555-dddddddddddd";
const API_KEY = "sk-test-secret-KEY-abcdef123456";

const IC_NAME = "In character";
const OOC_NAME = "Out of character";
const OTHER_CHANNEL_NAME = "Harbour masters";
const DRAFT_TEXT = "What do you make of the keeper's offer?";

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
      { id: CAMPAIGN_A, world_id: null, ruleset_id: "classic" },
      { id: CAMPAIGN_B, world_id: null, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_B, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    chat_channels: [
      { id: CHANNEL_A_IC, campaign_id: CAMPAIGN_A, name: IC_NAME, kind: "IC" },
      { id: CHANNEL_A_OOC, campaign_id: CAMPAIGN_A, name: OOC_NAME, kind: "OOC" },
      // The same GM's other campaign's channel: readable by this GM
      // without the campaign filter, invisible to a read scoped to
      // campaign A. Its name appears in no channel of campaign A.
      {
        id: CHANNEL_B_ONLY,
        campaign_id: CAMPAIGN_B,
        name: OTHER_CHANNEL_NAME,
        kind: "IC",
      },
      // The same name in the other campaign too: only the campaign
      // filter tells this campaign's channel apart.
      { id: "55555555-5555-4555-8555-eeeeeeeeeeee", campaign_id: CAMPAIGN_B, name: IC_NAME, kind: "IC" },
    ],
    assistant_conversations: [{ id: CONVERSATION_A, campaign_id: CAMPAIGN_A }],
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

/** Every write to the chat posts table — a draft must never make one. */
function chatPostWrites(calls: Recorded[]): Recorded[] {
  return calls.filter(
    (call) => call.url.includes("/rest/v1/chat_posts") && call.method === "POST",
  );
}

async function runChat(
  fake: ReturnType<typeof makeFake>,
  conversationId: string,
): Promise<Array<Record<string, unknown>>> {
  const handle = createGmAssistantHandler(baseEnv(), fake.fetchImpl);
  const res = await handle(chatRequest(conversationId, "Draft a post"));
  expect(res.status).toBe(200);
  return readSsePayloads(res);
}

function draftCall(args: Record<string, unknown>): ScriptedCall {
  return {
    id: "call-1",
    name: "draft_channel_post",
    arguments: JSON.stringify(args),
  };
}

describe("gm assistant post drafts (#409)", () => {
  it("saves a valid draft pending on the reply, enriched with the channel's id, and writes no chat post", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: ["Here is a draft."],
          toolCalls: [draftCall({ channel: OOC_NAME, text: DRAFT_TEXT })],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The channel read is scoped to this campaign and the exact name.
    const channelRead = fake.calls.find((call) => call.url.includes("/rest/v1/chat_channels"));
    expect(channelRead?.url).toContain(`campaign_id=eq.${CAMPAIGN_A}`);
    expect(channelRead?.url).toContain(`name=eq.${encodeURIComponent(OOC_NAME)}`);

    // The draft is saved on the reply that carried it.
    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      message_id: "reply-message-id",
      kind: "post-draft",
      state: "pending",
      problem: null,
    });
    const saved = saves[0].proposal as Record<string, unknown>;
    expect(saved).toMatchObject({
      kind: "post-draft",
      channel: OOC_NAME,
      text: DRAFT_TEXT,
      channelId: CHANNEL_A_OOC,
    });

    // The draft tool writes no chat post: nothing reaches chat_posts.
    expect(chatPostWrites(fake.calls)).toHaveLength(0);

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({
      type: "proposal",
      proposalId: "proposal-id-1",
      messageId: "reply-message-id",
      kind: "post-draft",
      state: "pending",
    });
    expect(event?.problem).toBeUndefined();
  });

  it("resolves a channel name this campaign shares with another campaign to this campaign's channel", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [draftCall({ channel: IC_NAME, text: DRAFT_TEXT })],
        },
      ],
    });
    await runChat(fake, CONVERSATION_A);

    // Both campaigns have an "In character" channel; only the campaign
    // filter keeps the other campaign's out of the read.
    const channelRead = fake.calls.find((call) => call.url.includes("/rest/v1/chat_channels"));
    expect(channelRead?.url).toContain(`campaign_id=eq.${CAMPAIGN_A}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "post-draft", state: "pending" });
    expect(saves[0].proposal).toMatchObject({ channelId: CHANNEL_A_IC });
    expect(chatPostWrites(fake.calls)).toHaveLength(0);
  });

  it("saves a draft naming another campaign's channel (same GM) invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [draftCall({ channel: OTHER_CHANNEL_NAME, text: DRAFT_TEXT })],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The read still carries this campaign's filter: without it the
    // other campaign's channel would have been found.
    const channelRead = fake.calls.find((call) => call.url.includes("/rest/v1/chat_channels"));
    expect(channelRead?.url).toContain(`campaign_id=eq.${CAMPAIGN_A}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    const problem = String(saves[0].problem ?? "");
    expect(problem).toContain(OTHER_CHANNEL_NAME);
    expect(problem.toLowerCase()).toContain("campaign");

    // An invalid draft still writes no chat post.
    expect(chatPostWrites(fake.calls)).toHaveLength(0);

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "post-draft", state: "invalid" });
    expect(String(event?.problem)).toContain(OTHER_CHANNEL_NAME);
  });

  it("saves a draft naming several of this campaign's channels with one name invalid, with the problem", async () => {
    const tables = defaultTables();
    tables.chat_channels.push({
      id: CHANNEL_A_OOC_DUP,
      campaign_id: CAMPAIGN_A,
      name: OOC_NAME,
      kind: "OOC",
    });
    const fake = makeFake({
      tables,
      replies: [
        {
          chunks: [],
          toolCalls: [draftCall({ channel: OOC_NAME, text: DRAFT_TEXT })],
        },
      ],
    });
    await runChat(fake, CONVERSATION_A);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "")).toMatch(/several|ambiguous/);
    expect(chatPostWrites(fake.calls)).toHaveLength(0);
  });

  it("saves a draft with no text invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [draftCall({ channel: OOC_NAME })],
        },
      ],
    });
    await runChat(fake, CONVERSATION_A);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "")).toMatch(/text/);
    expect(chatPostWrites(fake.calls)).toHaveLength(0);
  });

  it("saves a draft with no channel invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [draftCall({ text: DRAFT_TEXT })],
        },
      ],
    });
    await runChat(fake, CONVERSATION_A);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "")).toMatch(/channel/);
    expect(chatPostWrites(fake.calls)).toHaveLength(0);
  });
});
