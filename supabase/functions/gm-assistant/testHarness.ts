/**
 * The one shared harness for the GM assistant's server tests (rule:
 * copying a helper verbatim is Important, CODING_STANDARDS.md — this
 * module exists so readTools.test.ts, npcVoice.test.ts and
 * plotStepsRandomTables.test.ts import it instead of copying it).
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch. The fake database answers PostgREST filters (`eq`,
 * `neq`, `ilike`, `in`, `limit`) over its rows, so a read that forgot a
 * campaign or world filter would return another campaign's rows and
 * fail. What it misses (covered by the live tests): real row-level
 * security and the real upstream.
 *
 * Each test file keeps its own identity constants for the items it
 * reads (NPC ids, table ids, ...) and its own default tables; this
 * module holds the mechanism and the fixtures every file shares.
 */
import { expect } from "vitest";

import {
  createGmAssistantHandler,
  type GmAssistantEnv,
  type UpstreamFetch,
} from "./handler";
import { mintRs256, testJwks } from "./testTokens";

export const API_KEY = "sk-test-secret-KEY-abcdef123456";
export const GM_ID = "11111111-1111-4111-8111-111111111111";
export const CAMPAIGN_A = "22222222-2222-4222-8222-222222222222";
export const WORLD_A = "44444444-4444-4444-8444-aaaaaaaaaaaa";
export const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";

export function baseEnv(): GmAssistantEnv {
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

export type Row = Record<string, unknown>;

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

export interface ScriptedCall {
  id?: string;
  name: string;
  arguments: string;
}

export interface ScriptedReply {
  chunks?: string[];
  toolCalls?: ScriptedCall[];
}

export interface Recorded {
  url: string;
  method: string;
  authorization: string | null;
  apikey: string | null;
  body: unknown;
}

export interface ModelCall {
  /** The model id the request named (#414: which model an image went to). */
  model?: string;
  /**
   * One message as the model received it. `content` is the plain string a
   * text turn sends, or the parts an image turn sends (#414): read it with
   * `textOf` and `imageUrlsOf` rather than casting it.
   */
  messages: Array<{ role: string; content: unknown; tool_call_id?: string }>;
  tools?: Array<{ function: { name: string; description: string } }>;
}

/** The text of a message's content, plain or split into parts (#414). */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (part): part is { type: string; text?: unknown } =>
        !!part && typeof part === "object" && part.type === "text",
    )
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
}

/** The image data URLs a message's content parts carry (#414), in order. */
export function imageUrlsOf(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((part) => {
    if (!part || typeof part !== "object" || part.type !== "image_url") {
      return [];
    }
    const url = (part as { image_url?: { url?: unknown } }).image_url?.url;
    return typeof url === "string" ? [url] : [];
  });
}

/**
 * The bytes the fake storage answers with for a stored assistant image
 * (#414): four bytes standing in for a PNG, so a test can check the data
 * URL the model would receive without carrying a real picture.
 */
export const FAKE_IMAGE_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

export function makeFake(options: {
  tables?: Record<string, Row[]>;
  replies: ScriptedReply[];
  /**
   * The upstream's model list; defaults to the one stand-in model. A file
   * testing the server's model marks (#410) lists its own models here.
   */
  models?: Array<Record<string, unknown>>;
}): {
  fetchImpl: UpstreamFetch;
  calls: Recorded[];
  modelCalls: () => ModelCall[];
} {
  const tables = options.tables ?? {};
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
      return Response.json({
        data: options.models ?? [{ id: "test-chat-model", context_length: 4096 }],
      });
    }
    // Stored assistant images (#414) are read through the storage API with
    // the caller's own JWT; the fake answers the same bytes for any path the
    // function asks for, so the request and its headers are what a test
    // checks.
    if (url.includes("/storage/v1/object/")) {
      return new Response(FAKE_IMAGE_BYTES, {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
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

export function chatRequest(message: string): Request {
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

export function replyText(sse: string): string {
  return sse
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((payload) => payload !== "[DONE]")
    .map((payload) => (JSON.parse(payload) as { content?: string }).content ?? "")
    .join("");
}

export function toolResultsOf(modelCall: ModelCall): string[] {
  return modelCall.messages
    .filter((message) => message.role === "tool")
    .map((message) => textOf(message.content));
}

export async function runChat(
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
