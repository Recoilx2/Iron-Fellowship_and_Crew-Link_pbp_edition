/**
 * Unit tests for the GM assistant edge-function handler (ticket #129).
 *
 * Seam: the handler's HTTP boundary (Request in, Response out) with both
 * the PostgREST calls and the upstream model calls going through one
 * injected fetch. What this catches: routing, JWT checks, GM checks, the
 * allow-list, context sizes, the system prompt, streamed replies, stop
 * handling and the generic-error contract. What it misses (covered by the
 * live test): the Deno wiring, the gateway rewrite, real row-level security
 * and the real upstream.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createGmAssistantHandler,
  systemPrompt,
  type GmAssistantEnv,
  type UpstreamFetch,
} from "./handler";
import { mintHs256, mintRs256, testJwks } from "./testTokens";

const GM_ID = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN_ID = "22222222-2222-4222-8222-222222222222";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const API_KEY = "sk-test-secret-KEY-abcdef123456";
// The old shared secret from before the asymmetric switch (ticket #152):
// tokens signed with it must be refused, like any HS256 token.
const OLD_JWT_SECRET = "test-jwt-secret-that-is-long-enough";

function baseEnv(overrides: Partial<GmAssistantEnv> = {}): GmAssistantEnv {
  return {
    endpoint: "https://llm.test",
    apiKey: API_KEY,
    allowedModels: "",
    contextTokens: "",
    jwtJwks: testJwks(),
    supabaseUrl: "http://api-gw:8000",
    anonKey: "anon-key",
    siteUrl: "https://site.test",
    ...overrides,
  };
}

function gmToken(): string {
  return mintRs256({
    role: "authenticated",
    sub: GM_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
}

interface RecordedCall {
  url: string;
  method: string;
  authorization: string | null;
  apikey: string | null;
  body: unknown;
  signalAborted: boolean;
}

interface FakeOptions {
  rosterRole?: string | null;
  conversation?: { id: string; campaignId: string } | null;
  history?: Array<{ role: string; content: string }>;
  savedModel?: string | null;
  /** The model the GM picked for images (#414), null when none. */
  visionModel?: string | null;
  models?: Array<Record<string, unknown>>;
  modelsStatus?: number;
  chatStatus?: number;
  /** Status for the assistant_messages POST that saves the streamed reply. */
  replySaveStatus?: number;
  chatChunks?: string[];
  /**
   * One scripted upstream reply per model call, in order (#402): the
   * tool loop's later calls answer differently from its first. A reply
   * may name tool calls, streamed after its text with their arguments
   * split across two deltas (as a provider fragments them). Calls past
   * the end repeat the last scripted reply.
   */
  chatReplies?: Array<{
    chunks?: string[];
    toolCalls?: Array<{ id?: string; name: string; arguments: string }>;
  }>;
  stallChat?: boolean;
  failChatAfterChunks?: boolean;
  /** Artificial pause between streamed chunks, to let heartbeats fire. */
  chatDelayBetweenChunksMs?: number;
  /** The campaign row's ruleset id; the prompt names its catalogue name. */
  campaignRulesetId?: string;
  /** Catalogue rows by ruleset id, on top of the built-in names. */
  rulesetNames?: Record<string, string>;
}

function makeFake(options: FakeOptions = {}): {
  fetchImpl: UpstreamFetch;
  calls: RecordedCall[];
  abortedUpstream: { current: boolean };
} {
  const calls: RecordedCall[] = [];
  const abortedUpstream = { current: false };
  let chatCallCount = 0;
  const fetchImpl: UpstreamFetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init.headers);
    let body: unknown;
    try {
      body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    } catch {
      body = init.body;
    }
    const call: RecordedCall = {
      url,
      method: (init.method ?? "GET").toUpperCase(),
      authorization: headers.get("authorization"),
      apikey: headers.get("apikey"),
      body,
      signalAborted: false,
    };
    calls.push(call);
    const signal = init.signal as AbortSignal | undefined;
    if (signal) {
      if (signal.aborted) {
        call.signalAborted = true;
        abortedUpstream.current = true;
      } else {
        signal.addEventListener("abort", () => {
          call.signalAborted = true;
          abortedUpstream.current = true;
        });
      }
    }
    if (url.includes("/rest/v1/")) {
      if (url.includes("campaign_members")) {
        if (options.rosterRole) {
          return Response.json([{ role: options.rosterRole }]);
        }
        return Response.json([]);
      }
      if (url.includes("/campaigns?")) {
        // The context builder reads `world_id` from the same table; only
        // the ruleset lookup asks for `ruleset_id`.
        const select = new URL(url).searchParams.get("select") ?? "";
        if (!select.includes("ruleset_id")) return Response.json([]);
        return Response.json([
          { ruleset_id: options.campaignRulesetId ?? "classic" },
        ]);
      }
      if (url.includes("/rulesets?")) {
        const names: Record<string, string> = {
          classic: "Ironsworn",
          starforged: "Starforged",
          ...options.rulesetNames,
        };
        const id = new URL(url).searchParams.get("id")?.replace(/^eq\./, "");
        const name = id ? names[id] : undefined;
        return Response.json(name ? [{ name }] : []);
      }
      if (url.includes("assistant_conversations")) {
        if (options.conversation === undefined) {
          return Response.json([{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_ID }]);
        }
        return Response.json(options.conversation ? [options.conversation] : []);
      }
      if (url.includes("assistant_messages") && call.method === "GET") {
        // Emulate PostgREST: `history` is the stored table oldest first;
        // honour the single `order` and `limit` parameters the handler sends.
        const query = new URL(url).searchParams;
        const stored = [...(options.history ?? [])];
        if ((query.get("order") ?? "").startsWith("created_at.desc")) stored.reverse();
        const limit = Number(query.get("limit"));
        return Response.json(Number.isFinite(limit) && limit > 0 ? stored.slice(0, limit) : stored);
      }
      if (url.includes("assistant_messages") && call.method === "POST") {
        const body = call.body as { role?: unknown } | null;
        if (
          options.replySaveStatus !== undefined &&
          body?.role === "assistant"
        ) {
          // Only the reply save fails; the GM's own message saves fine.
          return new Response("{}", { status: options.replySaveStatus });
        }
        return Response.json([{ id: "new-message-id" }], { status: 201 });
      }
      if (url.includes("assistant_settings")) {
        // One row per GM: whichever columns the read asked for, the fake
        // answers with both, so a read selecting only `model` or only
        // `vision_model` (#414) still gets its value.
        if (options.savedModel || options.visionModel) {
          return Response.json([
            { model: options.savedModel ?? null, vision_model: options.visionModel ?? null },
          ]);
        }
        return Response.json([]);
      }
      return Response.json([]);
    }
    // A stored assistant image read back for the vision model (#414):
    // a PNG's magic bytes, so the shared bytes-sniffing read (#994)
    // types them as the image they stand in for.
    if (url.includes("/storage/v1/object/assistant-images/")) {
      return new Response(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        {
          status: 200,
          headers: { "Content-Type": "image/png" },
        },
      );
    }
    if (url.endsWith("/models")) {
      const status = options.modelsStatus ?? 200;
      if (status !== 200) {
        return new Response(JSON.stringify({ error: { message: "upstream boom" } }), { status });
      }
      return Response.json({
        data:
          options.models ??
          ([
            { id: "test-chat-model", context_length: 4096 },
            { id: "other-model" },
            { id: "third-model", context_length: 16384 },
          ] as Array<Record<string, unknown>>),
      });
    }
    if (url.endsWith("/chat/completions")) {
      const status = options.chatStatus ?? 200;
      if (status !== 200) {
        return new Response(
          JSON.stringify({ error: { message: "upstream boom", type: "server_error" } }),
          { status },
        );
      }
      const scripted = options.chatReplies?.length
        ? options.chatReplies[Math.min(chatCallCount, options.chatReplies.length - 1)]
        : undefined;
      chatCallCount += 1;
      const chunks = scripted?.chunks ?? options.chatChunks ?? ["Hello", " there"];
      if (options.stallChat) {
        // Never responds: the caller must abort.
        await new Promise<void>((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
        return new Response("never", { status: 200 });
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`,
              ),
            );
            if (options.failChatAfterChunks) {
              // Let the handler read the chunk just enqueued before
              // breaking, so the failure lands mid-reply, not before it.
              await new Promise((resolve) => setTimeout(resolve, 10));
              controller.error(new Error("upstream mid-stream boom"));
              return;
            }
            if (options.chatDelayBetweenChunksMs) {
              await new Promise((resolve) =>
                setTimeout(resolve, options.chatDelayBetweenChunksMs),
              );
            }
          }
          for (const [index, toolCall] of (scripted?.toolCalls ?? []).entries()) {
            const splitAt = Math.ceil(toolCall.arguments.length / 2);
            const pieces = [
              toolCall.arguments.slice(0, splitAt),
              toolCall.arguments.slice(splitAt),
            ];
            pieces.forEach((piece, pieceIndex) => {
              const delta =
                pieceIndex === 0
                  ? {
                      index,
                      id: toolCall.id ?? `call-${index}`,
                      type: "function",
                      function: { name: toolCall.name, arguments: piece },
                    }
                  : { index, function: { arguments: piece } };
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [delta] } }] })}\n\n`,
                ),
              );
            });
          }
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, calls, abortedUpstream };
}

function restCalls(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.url.includes("/rest/v1/"));
}

async function readSseContents(res: Response): Promise<string[]> {
  const text = await res.text();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((payload) => payload !== "[DONE]")
    .map((payload) => (JSON.parse(payload) as { content: string }).content);
}

describe("gm assistant handler routing and auth", () => {
  it("answers unknown paths with the placeholder code", async () => {
    const { fetchImpl } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request("http://x/smoke-probe", {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "FUNCTIONS_NOT_CONFIGURED" });
  });

  it("refuses anonymous callers on both endpoints", async () => {
    const { fetchImpl } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const models = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`),
    );
    expect(models.status).toBe(401);
    expect(await models.json()).toMatchObject({ code: "UNAUTHORIZED" });
    const chat = await handle(
      new Request("http://x/gm-assistant/chat", {
        method: "POST",
        body: JSON.stringify({ conversationId: CONVERSATION_ID, message: "hi" }),
      }),
    );
    expect(chat.status).toBe(401);
  });

  it("refuses forged, expired and non-authenticated tokens", async () => {
    const { fetchImpl } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    // An HS256 token signed with the old shared secret: refused like any
    // HS256 token, even though the secret was once the stack's own.
    const oldSecret = mintHs256(
      { role: "authenticated", sub: GM_ID, exp: Date.now() / 1000 + 3600 },
      OLD_JWT_SECRET,
    );
    const wrongKey = mintHs256(
      { role: "authenticated", sub: GM_ID, exp: Date.now() / 1000 + 3600 },
      "wrong-secret",
    );
    for (const token of [
      oldSecret,
      wrongKey,
      mintRs256({ role: "service_role", sub: GM_ID, exp: Date.now() / 1000 + 3600 }),
      mintRs256({ role: "authenticated", sub: GM_ID, exp: Date.now() / 1000 - 10 }),
      mintRs256({ role: "authenticated", sub: "not-a-uuid", exp: Date.now() / 1000 + 3600 }),
      "not.a.token",
    ]) {
      const res = await handle(
        new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(res.status).toBe(401);
    }
  });

  it("answers preflight only for the site's own origin", async () => {
    const { fetchImpl } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const allowed = await handle(
      new Request("http://x/gm-assistant/chat", {
        method: "OPTIONS",
        headers: { Origin: "https://site.test" },
      }),
    );
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("https://site.test");
    const denied = await handle(
      new Request("http://x/gm-assistant/chat", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.test" },
      }),
    );
    expect(denied.status).toBe(204);
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("echoes CORS only for the site's own origin", async () => {
    const { fetchImpl } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const good = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}`, Origin: "https://site.test" },
      }),
    );
    expect(good.headers.get("Access-Control-Allow-Origin")).toBe("https://site.test");
    const bad = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}`, Origin: "https://evil.test" },
      }),
    );
    expect(bad.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("gm assistant models endpoint", () => {
  it("reports not set up when no endpoint is configured", async () => {
    const { fetchImpl, calls } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(baseEnv({ endpoint: "" }), fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_SET_UP" });
    // The GM check runs first, but the endpoint is never contacted.
    expect(calls.some((call) => !call.url.includes("/rest/v1/"))).toBe(false);
  });

  it("refuses callers who are not GMs of the campaign", async () => {
    for (const rosterRole of ["player", null]) {
      const { fetchImpl } = makeFake({ rosterRole });
      const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
      const res = await handle(
        new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
          headers: { Authorization: `Bearer ${gmToken()}` },
        }),
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("rejects a missing campaign id", async () => {
    const { fetchImpl } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request("http://x/gm-assistant/models", {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("filters by the allow-list and sizes each model", async () => {
    const { fetchImpl } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(
      baseEnv({ allowedModels: " test-chat-model , third-model " }),
      fetchImpl,
    );
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      endpointHost: "llm.test",
      models: [
        { id: "test-chat-model", context_tokens: 4096, supports_images: false, supports_tools: true },
        { id: "third-model", context_tokens: 16384, supports_images: false, supports_tools: true },
      ],
    });
  });

  it("marks the models the server config lists as taking images (#411)", async () => {
    const { fetchImpl } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(
      baseEnv({ imageModels: " third-model " }),
      fetchImpl,
    );
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      endpointHost: "llm.test",
      models: [
        { id: "test-chat-model", context_tokens: 4096, supports_images: false, supports_tools: true },
        { id: "other-model", context_tokens: 8192, supports_images: false, supports_tools: true },
        { id: "third-model", context_tokens: 16384, supports_images: true, supports_tools: true },
      ],
    });
  });

  it("reports only the host of the endpoint, never userinfo, path, query or key", async () => {
    const { fetchImpl } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(
      baseEnv({ endpoint: "https://user:hunter2@llm.test:8443/v1/?token=abc#frag" }),
      fetchImpl,
    );
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    const text = await res.text();
    expect(JSON.parse(text).endpointHost).toBe("llm.test:8443");
    for (const secret of ["user", "hunter2", "/v1", "token=", "abc", "frag", API_KEY]) {
      expect(text).not.toContain(secret);
    }
  });

  it("reports a null endpoint host when the endpoint cannot be parsed", async () => {
    const { fetchImpl } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(baseEnv({ endpoint: "not a url" }), fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    const body = (await res.json()) as { endpointHost?: unknown };
    expect(body.endpointHost ?? null).toBeNull();
    expect(JSON.stringify(body)).not.toContain("not a url");
  });

  it("falls back to the default context size without an upstream value", async () => {
    const { fetchImpl } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(await res.json()).toEqual({
      endpointHost: "llm.test",
      models: [
        { id: "test-chat-model", context_tokens: 4096, supports_images: false, supports_tools: true },
        { id: "other-model", context_tokens: 8192, supports_images: false, supports_tools: true },
        { id: "third-model", context_tokens: 16384, supports_images: false, supports_tools: true },
      ],
    });
  });

  it("uses the configured context size as the fallback", async () => {
    const { fetchImpl } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(baseEnv({ contextTokens: "32768" }), fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    const body = (await res.json()) as {
      models: Array<{ id: string; context_tokens: number; supports_images: boolean; supports_tools: boolean }>;
    };
    expect(body.models.find((model) => model.id === "other-model")).toEqual({
      id: "other-model",
      context_tokens: 32768,
      supports_images: false,
      supports_tools: true,
    });
  });

  it("sends no upstream credentials when no key is configured", async () => {
    const { fetchImpl, calls } = makeFake({ rosterRole: "gm" });
    const handle = createGmAssistantHandler(baseEnv({ apiKey: "  " }), fetchImpl);
    const models = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(models.status).toBe(200);
    const chat = await handle(
      new Request("http://x/gm-assistant/chat", {
        method: "POST",
        headers: { Authorization: `Bearer ${gmToken()}` },
        body: JSON.stringify({ conversationId: CONVERSATION_ID, message: "hi" }),
      }),
    );
    expect(chat.status).toBe(200);
    await chat.text();
    for (const call of calls) {
      if (!call.url.includes("/rest/v1/")) {
        expect(call.authorization).toBeNull();
      }
    }
  });

  it("turns an upstream failure into a generic error with a reference", async () => {    const { fetchImpl } = makeFake({ rosterRole: "gm", modelsStatus: 500 });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; message: string; ref: string };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(JSON.stringify(body)).not.toContain(API_KEY);
  });
});

describe("gm assistant chat endpoint", () => {
  function chatRequest(body: unknown, signal?: AbortSignal): Request {
    return new Request("http://x/gm-assistant/chat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${gmToken()}`,
        "Content-Type": "application/json",
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
      signal,
    });
  }

  it("rejects invalid bodies", async () => {
    const { fetchImpl } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    for (const body of [
      "not json",
      {},
      { conversationId: "nope", message: "hi" },
      { conversationId: CONVERSATION_ID, message: "   " },
    ]) {
      const res = await handle(chatRequest(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
    }
  });

  it("reports not set up when no endpoint is configured", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createGmAssistantHandler(baseEnv({ endpoint: "" }), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_SET_UP" });
    // The ownership check runs first, but the endpoint is never contacted.
    expect(calls.some((call) => !call.url.includes("/rest/v1/"))).toBe(false);
  });

  it("hides conversations the caller does not own", async () => {
    const { fetchImpl } = makeFake({ conversation: null });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "CONVERSATION_NOT_FOUND" });
  });

  it("streams the reply and saves both messages with the caller JWT", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const request = chatRequest({ conversationId: CONVERSATION_ID, message: "What next?" });
    // Compare against the token the request actually carried, not a freshly
    // minted one: `exp` comes from `Date.now()`, so a second boundary between
    // the request and this assertion would make two mints differ (ticket #231).
    const authorization = request.headers.get("Authorization");
    const res = await handle(request);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    expect(await readSseContents(res)).toEqual(["Hello", " there"]);

    const rest = restCalls(calls);
    expect(rest.length).toBeGreaterThan(0);
    for (const call of rest) {
      expect(call.authorization).toBe(authorization);
      expect(call.apikey).toBe("anon-key");
    }
    const saves = rest.filter(
      (call) => call.url.includes("assistant_messages") && call.method === "POST",
    );
    expect(saves).toHaveLength(2);
    expect(saves[0].body).toMatchObject({
      conversation_id: CONVERSATION_ID,
      role: "user",
      content: "What next?",
      stopped_partway: false,
    });
    expect(saves[1].body).toMatchObject({
      conversation_id: CONVERSATION_ID,
      role: "assistant",
      content: "Hello there",
      stopped_partway: false,
    });

    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    expect(upstream?.authorization).toBe(`Bearer ${API_KEY}`);
    const outgoing = (upstream?.body as { messages: Array<{ role: string; content: string }> })
      .messages;
    expect(outgoing[0]).toMatchObject({ role: "system" });
    expect(outgoing[0].content).toContain("Ironsworn");
    expect(outgoing[0].content.toLowerCase()).toContain("draft");
    expect(outgoing.at(-1)).toMatchObject({ role: "user", content: "What next?" });
  });

  it("offers the search, get, propose and draft tools to the model on a chat turn", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Who is Mira?" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const body = upstream?.body as {
      tools: Array<{ type: string; function: { name: string } }>;
    };
    expect(body.tools.map((tool) => [tool.type, tool.function.name])).toEqual([
      ["function", "search_campaign"],
      ["function", "get_campaign_item"],
      ["function", "list_plot_steps"],
      ["function", "get_random_table"],
      ["function", "roll_random_table"],
      ["function", "search_ruleset"],
      ["function", "get_ruleset_move"],
      ["function", "get_ruleset_oracle"],
      ["function", "roll_ruleset_oracle"],
      ["function", "get_recent_posts"],
      ["function", "propose_campaign_item"],
      ["function", "draft_channel_post"],
    ]);
    const prompt = (upstream?.body as { messages: Array<{ content: string }> }).messages[0].content;
    expect(prompt).toContain("look up");
  });

  it("offers no tools for an outline revision, and still saves the marked reply", async () => {
    const { fetchImpl, calls } = makeFake({ chatChunks: ["<<<OUTLINE-BEGIN>>>\nAct one\n<<<OUTLINE-END>>>"] });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Tighten it", mode: "outline-revision" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    expect(upstream?.body).not.toHaveProperty("tools");
  });

  it("runs a scripted tool call, sends its result to the next model call and streams the final reply", async () => {
    const { fetchImpl, calls } = makeFake({
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "search_campaign",
              arguments: JSON.stringify({ kind: "npc", query: "mira" }),
            },
          ],
        },
        { chunks: ["No world ", "is linked."] },
      ],
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Who is Mira?" }),
    );
    expect(res.status).toBe(200);
    expect(await readSseContents(res)).toEqual(["No world ", "is linked."]);

    const modelCalls = calls.filter((call) => call.url.endsWith("/chat/completions"));
    expect(modelCalls).toHaveLength(2);
    const second = (modelCalls[1].body as {
      messages: Array<{ role: string; content: string; tool_call_id?: string }>;
    }).messages;
    // This fake's campaign has no world, so the world kinds say so.
    expect(second.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call-1" });
    expect(second.at(-1)?.content.toLowerCase()).toContain("no world linked");
    const saves = calls.filter(
      (call) => call.url.includes("assistant_messages") && call.method === "POST",
    );
    expect(saves.at(-1)?.body).toMatchObject({ role: "assistant", content: "No world is linked." });
  });

  it("names the campaign's Starforged ruleset in the system prompt", async () => {
    const { fetchImpl, calls } = makeFake({ campaignRulesetId: "starforged" });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const outgoing = (upstream?.body as { messages: Array<{ content: string }> }).messages;
    expect(outgoing[0].content).toContain("Starforged");
    expect(outgoing[0].content).not.toContain("Ironsworn");
  });

  it("names the campaign's Ironsworn ruleset in the system prompt", async () => {
    const { fetchImpl, calls } = makeFake({ campaignRulesetId: "classic" });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const outgoing = (upstream?.body as { messages: Array<{ content: string }> }).messages;
    expect(outgoing[0].content).toContain("Ironsworn");
    expect(outgoing[0].content).not.toContain("Starforged");
  });

  it("names a user ruleset by its catalogue name in the system prompt", async () => {
    const { fetchImpl, calls } = makeFake({
      campaignRulesetId: "user-ruleset-1",
      rulesetNames: { "user-ruleset-1": "Frontier Voyages" },
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const outgoing = (upstream?.body as { messages: Array<{ content: string }> }).messages;
    expect(outgoing[0].content).toContain("Frontier Voyages");
  });

  it("falls back to an unnamed prompt when the catalogue has no such ruleset", async () => {
    const { fetchImpl, calls } = makeFake({ campaignRulesetId: "missing-ruleset" });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const outgoing = (upstream?.body as { messages: Array<{ content: string }> }).messages;
    expect(outgoing[0].content).toContain("play-by-post campaign.");
    expect(outgoing[0].content).not.toContain("using the");
  });

  it("sizes the instruction by the campaign's ruleset prompt", async () => {
    const { fetchImpl } = makeFake({ rosterRole: "gm", campaignRulesetId: "starforged" });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/context-size?campaignId=${CAMPAIGN_ID}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { instructionChars: number };
    expect(body.instructionChars).toBe(systemPrompt("Starforged").length);
  });

  it("forwards the conversation history ahead of the new message", async () => {
    const { fetchImpl, calls } = makeFake({
      history: [
        { role: "user", content: "First question" },
        { role: "assistant", content: "First answer" },
      ],
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Then what?" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const outgoing = (upstream?.body as { messages: Array<{ role: string; content: string }> })
      .messages;
    expect(outgoing.slice(1)).toEqual([
      { role: "user", content: "First question" },
      { role: "assistant", content: "First answer" },
      { role: "user", content: "Then what?" },
    ]);
  });

  it("sends the newest 100 stored messages, oldest first", async () => {
    const history = Array.from({ length: 130 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `message ${index + 1}`,
    }));
    const { fetchImpl, calls } = makeFake({ history });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "latest" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const historyCall = calls.find(
      (call) => call.url.includes("assistant_messages") && call.method === "GET",
    );
    const query = new URL(historyCall?.url ?? "http://x").searchParams;
    expect(query.getAll("order")).toEqual(["created_at.desc,id.desc"]);
    expect(query.get("limit")).toBe("100");
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const outgoing = (upstream?.body as { messages: Array<{ content: string }> }).messages;
    const sent = outgoing.slice(1, -1).map((message) => message.content);
    expect(sent).toHaveLength(100);
    expect(sent[0]).toBe("message 31");
    expect(sent[99]).toBe("message 130");
    expect(outgoing[outgoing.length - 1].content).toBe("latest");
  });

  it("uses the GM's saved model when the endpoint still offers it", async () => {
    const { fetchImpl, calls } = makeFake({ savedModel: "third-model" });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    expect((upstream?.body as { model: string }).model).toBe("third-model");
  });

  it("falls back to the first allowed model when the saved one is gone", async () => {
    const { fetchImpl, calls } = makeFake({ savedModel: "retired-model" });
    const handle = createGmAssistantHandler(
      baseEnv({ allowedModels: "third-model,other-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    // The allow-list filters the endpoint's order, so other-model (which the
    // endpoint lists first) wins over the retired saved choice.
    expect((upstream?.body as { model: string }).model).toBe("other-model");
  });

  it("cancels the upstream request when the browser aborts, keeping the partial", async () => {
    const logged: string[] = [];
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    try {
      const { fetchImpl, calls, abortedUpstream } = makeFake({
        chatChunks: ["Part one ", "part two ", "part three"],
      });
      const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
      const controller = new AbortController();
      const res = await handle(
        chatRequest({ conversationId: CONVERSATION_ID, message: "tell me" }, controller.signal),
      );
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const first = await reader.read();
      expect(first.done).toBe(false);
      controller.abort();
      await reader.read().catch(() => undefined);
      await reader.cancel().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(abortedUpstream.current).toBe(true);
      // A caller hang-up is never logged as a failure (#609).
      expect(logged).toEqual([]);
      const saves = restCalls(calls).filter(
        (call) => call.url.includes("assistant_messages") && call.method === "POST",
      );
      const partial = saves.find(
        (call) => (call.body as { role: string }).role === "assistant",
      );
      expect((partial?.body as { stopped_partway: boolean }).stopped_partway).toBe(true);
      expect(
        ((partial?.body as { content: string }).content ?? "").length,
      ).toBeGreaterThan(0);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("logs a reference and sends an upstream error event when the upstream stream breaks mid-read, with no caller abort (#609)", async () => {
    const logged: string[] = [];
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    try {
      const { fetchImpl, calls } = makeFake({
        chatChunks: ["Part one "],
        failChatAfterChunks: true,
      });
      const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
      const res = await handle(
        chatRequest({ conversationId: CONVERSATION_ID, message: "tell me" }),
      );
      expect(res.status).toBe(200);
      const text = await res.text();
      const payloads = text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).trim())
        .filter((payload) => payload !== "[DONE]")
        .map((payload) => JSON.parse(payload) as Record<string, unknown>);
      const errorEvent = payloads.find((payload) => payload.type === "error");
      expect(errorEvent?.code).toBe("UPSTREAM_ERROR");
      const ref = errorEvent?.ref;
      expect(ref).toMatch(/^[0-9A-Z]{6}$/);
      // The same reference is logged server-side under the assistant's name.
      expect(
        logged.some(
          (line) =>
            line.startsWith("[gm-assistant] ") &&
            line.includes(`ref=${String(ref)}`) &&
            line.includes("code=UPSTREAM_ERROR") &&
            line.includes("route=POST /gm-assistant/chat") &&
            line.includes("detail=upstream stream failed (Error)"),
        ),
      ).toBe(true);
      // The partial reply is kept and marked stopped, but the GM was told
      // it failed (error event + reference above), so it is not saved
      // silently as a caller hang-up (#609, as the builder's #599).
      // The reply save finishes after the stream closes, so wait for
      // it rather than racing it.
      await vi.waitFor(() => {
        const saves = restCalls(calls).filter(
          (call) => call.url.includes("assistant_messages") && call.method === "POST",
        );
        const partial = saves.find(
          (call) => (call.body as { role: string }).role === "assistant",
        );
        expect(partial?.body).toMatchObject({
          role: "assistant",
          content: "Part one ",
          stopped_partway: true,
        });
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("treats a cancelled response stream as a hang-up and logs nothing (#609)", async () => {
    const logged: string[] = [];
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    try {
      const { fetchImpl, calls, abortedUpstream } = makeFake({
        chatChunks: ["Part one ", "part two ", "part three"],
        chatDelayBetweenChunksMs: 50,
      });
      const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
      // No signal on the request: the hang-up arrives only as a
      // cancel of the response stream, never as req.signal abort.
      const res = await handle(
        chatRequest({ conversationId: CONVERSATION_ID, message: "tell me" }),
      );
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const first = await reader.read();
      expect(first.done).toBe(false);
      await reader.cancel().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(abortedUpstream.current).toBe(true);
      expect(logged).toEqual([]);
      const saves = restCalls(calls).filter(
        (call) => call.url.includes("assistant_messages") && call.method === "POST",
      );
      const partial = saves.find(
        (call) => (call.body as { role: string }).role === "assistant",
      );
      expect((partial?.body as { stopped_partway: boolean }).stopped_partway).toBe(true);
      expect((partial?.body as { content: string }).content).toContain("Part one");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("sends SSE comment heartbeats while the upstream is slow", async () => {
    // A stalled upstream sends nothing, so a hung-up browser is only noticed
    // on the next write: the handler emits `: ping` comment heartbeats to
    // keep the stream alive (and to defeat proxy idle timeouts). Parsers
    // must skip them, so only real content reaches the reply.
    const { fetchImpl } = makeFake({
      chatChunks: ["Hello", " world"],
      chatDelayBetweenChunksMs: 120,
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl, {
      heartbeatMs: 30,
    });
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "slow please" }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(": ping");
    expect(text).toContain("data: [DONE]");
    expect(await readSseContents(new Response(text))).toEqual([
      "Hello",
      " world",
    ]);
  });

  it("turns an upstream chat failure into a generic error", async () => {
    const { fetchImpl } = makeFake({ chatStatus: 429 });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; ref: string };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(JSON.stringify(body)).not.toContain(API_KEY);
    expect(res.headers.get("Authorization")).toBeNull();
  });

  it("never exposes the key in any response", async () => {
    const scenarios: Array<{ fake: FakeOptions; body: unknown; path: string }> = [
      { fake: { rosterRole: "gm", modelsStatus: 500 }, body: null, path: "models" },
      { fake: {}, body: { conversationId: CONVERSATION_ID, message: "hi" }, path: "chat-fail" },
    ];
    for (const scenario of scenarios) {
      const { fetchImpl } = makeFake(
        scenario.path === "chat-fail" ? { chatStatus: 500 } : scenario.fake,
      );
      const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
      const res =
        scenario.path === "models"
          ? await handle(
              new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, {
                headers: { Authorization: `Bearer ${gmToken()}` },
              }),
            )
          : await handle(chatRequest(scenario.body));
      const text = scenario.path === "models" ? await res.text() : await res.text();
      expect(text).not.toContain(API_KEY);
      for (const [, value] of res.headers) {
        expect(value).not.toContain(API_KEY);
      }
    }
  });
});

describe("gm assistant error logging (ticket #170)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const SECRET_MESSAGE = "PROMPT-TEXT-private-scene-notes-xyz";
  const SECRET_FIELD = "BODY-FIELD-should-never-be-logged-987";

  interface Scenario {
    code: string;
    status: number;
    fake?: FakeOptions;
    env?: Partial<GmAssistantEnv>;
    request: (token: string) => Request;
  }

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const chatBody = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ conversationId: CONVERSATION_ID, message: SECRET_MESSAGE, extra: SECRET_FIELD, ...extra });
  const previewBody = (campaignId: string) =>
    JSON.stringify({ campaignId, context: { notes: SECRET_FIELD }, message: SECRET_MESSAGE });

  const scenarios: Scenario[] = [
    {
      code: "UNAUTHORIZED",
      status: 401,
      request: () =>
        new Request("http://x/gm-assistant/chat", { method: "POST", body: chatBody() }),
    },
    {
      code: "INVALID_REQUEST",
      status: 400,
      request: (token) =>
        new Request("http://x/gm-assistant/chat", {
          method: "POST",
          headers: bearer(token),
          body: JSON.stringify({ conversationId: "not-a-uuid", message: SECRET_MESSAGE, extra: SECRET_FIELD }),
        }),
    },
    {
      code: "INVALID_REQUEST",
      status: 400,
      request: (token) =>
        new Request("http://x/gm-assistant/models?campaignId=nope", { headers: bearer(token) }),
    },
    {
      code: "INVALID_REQUEST",
      status: 400,
      request: (token) =>
        new Request("http://x/gm-assistant/context-size", {
          method: "POST",
          headers: bearer(token),
          body: previewBody("not-a-uuid"),
        }),
    },
    {
      code: "FORBIDDEN",
      status: 403,
      fake: { rosterRole: null },
      request: (token) =>
        new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, { headers: bearer(token) }),
    },
    {
      code: "FORBIDDEN",
      status: 403,
      fake: { rosterRole: null },
      request: (token) =>
        new Request("http://x/gm-assistant/context-size", {
          method: "POST",
          headers: bearer(token),
          body: previewBody(CAMPAIGN_ID),
        }),
    },
    {
      code: "NOT_SET_UP",
      status: 503,
      fake: { rosterRole: "gm" },
      env: { endpoint: "" },
      request: (token) =>
        new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, { headers: bearer(token) }),
    },
    {
      code: "NOT_SET_UP",
      status: 503,
      env: { endpoint: "" },
      request: (token) =>
        new Request("http://x/gm-assistant/chat", {
          method: "POST",
          headers: bearer(token),
          body: chatBody(),
        }),
    },
    {
      code: "CONVERSATION_NOT_FOUND",
      status: 404,
      fake: { conversation: null },
      request: (token) =>
        new Request("http://x/gm-assistant/chat", {
          method: "POST",
          headers: bearer(token),
          body: chatBody(),
        }),
    },
    {
      code: "PAYLOAD_TOO_LARGE",
      status: 413,
      fake: { rosterRole: "gm" },
      request: (token) =>
        new Request("http://x/gm-assistant/context-size", {
          method: "POST",
          headers: bearer(token),
          body: JSON.stringify({ campaignId: CAMPAIGN_ID, pad: "x".repeat(2_000_000), m: SECRET_MESSAGE }),
        }),
    },
    {
      code: "UPSTREAM_ERROR",
      status: 502,
      fake: { rosterRole: "gm", modelsStatus: 500 },
      request: (token) =>
        new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, { headers: bearer(token) }),
    },
    {
      code: "UPSTREAM_ERROR",
      status: 502,
      fake: { chatStatus: 500 },
      request: (token) =>
        new Request("http://x/gm-assistant/chat", {
          method: "POST",
          headers: bearer(token),
          body: chatBody(),
        }),
    },
    {
      code: "FUNCTIONS_NOT_CONFIGURED",
      status: 404,
      // The handler's wrong-method 404 (the production unknown-route answer
      // lives in main/index.ts).
      request: (token) => new Request("http://x/gm-assistant/chat", { headers: bearer(token) }),
    },
  ];

  it.each(scenarios.map((s, i) => [`${s.code} #${i}`, s] as const))(
    "%s: the reference appears in exactly one log line and nothing private does",
    async (_name, scenario) => {
      const lines: string[] = [];
      const capture = (...args: unknown[]) => {
        lines.push(args.map((arg) => String(arg)).join(" "));
      };
      vi.spyOn(console, "error").mockImplementation(capture);
      vi.spyOn(console, "log").mockImplementation(capture);
      vi.spyOn(console, "warn").mockImplementation(capture);
      vi.spyOn(console, "info").mockImplementation(capture);

      const token = gmToken();
      const { fetchImpl } = makeFake(scenario.fake);
      const handle = createGmAssistantHandler(baseEnv(scenario.env), fetchImpl);
      const res = await handle(scenario.request(token));
      expect(res.status).toBe(scenario.status);
      const body = (await res.json()) as { code: string; ref: string };
      expect(body.code).toBe(scenario.code);
      expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);

      const matching = lines.filter((line) => line.includes(body.ref));
      expect(matching).toHaveLength(1);
      expect(lines).toHaveLength(1);
      expect(matching[0]).toContain(scenario.code);
      expect(matching[0]).toContain(String(scenario.status));
      expect(matching[0]).toContain(new URL(scenario.request(token).url).pathname);

      const all = lines.join("\n");
      for (const forbidden of [token, GM_ID, CAMPAIGN_ID, API_KEY, SECRET_MESSAGE, SECRET_FIELD, "Bearer"]) {
        expect(all).not.toContain(forbidden);
      }
      expect(all).not.toContain("?");
    },
  );

  const throwingScenarios: Array<{ name: string; shouldThrow: (url: string) => boolean; request: (token: string) => Request }> = [
    {
      name: "a PostgREST URL carrying the user id",
      shouldThrow: (url) => url.includes("/rest/v1/campaign_members"),
      request: (token) =>
        new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, { headers: bearer(token) }),
    },
    {
      name: "the chat endpoint with a key in the query string",
      // Only the chat-completions call: the models call happens first and
      // has its own catch, so matching it here would leave the upstream
      // chat catch untested (ticket #151).
      shouldThrow: (url) => url.includes("/chat/completions"),
      request: (token) =>
        new Request("http://x/gm-assistant/chat", { method: "POST", headers: bearer(token), body: chatBody() }),
    },
    {
      name: "the model list endpoint with a key in the query string",
      shouldThrow: (url) => url.includes("llm.test"),
      request: (token) =>
        new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_ID}`, { headers: bearer(token) }),
    },
    {
      name: "the saved-context read carrying the user id",
      shouldThrow: (url) => url.includes("/rest/v1/") && !url.includes("campaign_members"),
      request: (token) =>
        new Request(`http://x/gm-assistant/context-size?campaignId=${CAMPAIGN_ID}`, { headers: bearer(token) }),
    },
  ];

  it.each(throwingScenarios.map((s) => [s.name, s] as const))(
    "never logs the URL of a thrown fetch error: %s",
    async (_name, scenario) => {
      const lines: string[] = [];
      vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
        lines.push(args.map((arg) => String(arg)).join(" "));
      });
      const token = gmToken();
      const { fetchImpl: inner } = makeFake({ rosterRole: "gm" });
      const fetchImpl: UpstreamFetch = async (input, init) => {
        const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (scenario.shouldThrow(raw)) {
          const url = raw.includes("llm.test") ? `${raw}?key=${API_KEY}` : `${raw}&user_id=eq.${GM_ID}`;
          throw new TypeError(`error sending request for url (${url})`);
        }
        return inner(input, init);
      };
      const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
      const res = await handle(scenario.request(token));
      expect(res.status).toBe(502);
      const body = (await res.json()) as { ref: string };
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(body.ref);
      expect(lines[0]).toContain("TypeError");
      for (const forbidden of [GM_ID, API_KEY, token, "error sending request"]) {
        expect(lines[0]).not.toContain(forbidden);
      }
    },
  );

  it("answers an uncaught exception with a reference and one log line", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      lines.push(args.map((arg) => String(arg)).join(" "));
    });
    const { fetchImpl: inner } = makeFake();
    const fetchImpl: UpstreamFetch = async (input, init) => {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (raw.includes("assistant_conversations")) {
        throw new TypeError(`error sending request for url (${raw}&u=${GM_ID})`);
      }
      return inner(input, init);
    };
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request("http://x/gm-assistant/chat", {
        method: "POST",
        headers: bearer(gmToken()),
        body: chatBody(),
      }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; ref: string };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(body.ref);
    expect(lines[0]).toContain("unhandled TypeError");
    expect(lines[0]).not.toContain(GM_ID);
  });

  it("logs a failed reply save with a reference and no conversation id (ticket #183)", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      lines.push(args.map((arg) => String(arg)).join(" "));
    });
    const token = gmToken();
    const { fetchImpl } = makeFake({ rosterRole: "gm", replySaveStatus: 500 });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request("http://x/gm-assistant/chat", {
        method: "POST",
        headers: bearer(token),
        body: chatBody(),
      }),
    );
    // The stream itself succeeds; only the save of the finished reply
    // fails, after the SSE body has already been read to the end.
    expect(res.status).toBe(200);
    const contents = await readSseContents(res);
    expect(contents.join("")).toBe("Hello there");
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    expect(lines[0]).toMatch(
      /^\[gm-assistant\] ref=[0-9A-HJKLMNP-Z]{6} code=REPLY_SAVE_FAILED detail=assistant reply save failed$/,
    );
    for (const forbidden of [CONVERSATION_ID, GM_ID, token, API_KEY]) {
      expect(lines[0]).not.toContain(forbidden);
    }
  });
});

describe("gm assistant image messages", () => {
  /** An image path in the GM's own folder of this conversation (#413). */
  const imagePath = `${GM_ID}/${CONVERSATION_ID}/map.png`;

  function postChat(body: unknown): Request {
    return new Request("http://x/gm-assistant/chat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${gmToken()}`,
        "Content-Type": "application/json",
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  function userSavings(calls: RecordedCall[]): Array<Record<string, unknown>> {
    return restCalls(calls)
      .filter(
        (call) =>
          call.url.includes("assistant_messages") && call.method === "POST",
      )
      .map((call) => call.body as Record<string, unknown>)
      .filter((body) => body.role === "user");
  }

  /**
   * An env with one model marked as taking images, and the fake's settings
   * naming it (#414): an image message only reaches a model the server
   * marks, so these cases configure one.
   */
  function imageEnv(): GmAssistantEnv {
    return baseEnv({
      imageModels: "test-chat-model",
      toolModels: "",
    });
  }

  it("saves an image-only message with its images", async () => {
    const { fetchImpl, calls } = makeFake({ visionModel: "test-chat-model" });
    const handle = createGmAssistantHandler(imageEnv(), fetchImpl);
    const res = await handle(
      postChat({ conversationId: CONVERSATION_ID, message: "", imagePaths: [imagePath] }),
    );
    expect(res.status).toBe(200);
    expect(await readSseContents(res)).toEqual(["Hello", " there"]);

    const [saved] = userSavings(calls);
    expect(saved).toMatchObject({
      conversation_id: CONVERSATION_ID,
      role: "user",
      content: "",
      image_paths: [imagePath],
    });

    // The model is never sent a blank user turn: the note that the GM sent
    // images rides beside the images themselves (#414).
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const outgoing = (
      upstream?.body as {
        messages: Array<{
          role: string;
          content: string | Array<{ type: string; text?: string }>;
        }>;
      }
    ).messages;
    const last = outgoing.at(-1);
    expect(last?.role).toBe("user");
    const text = Array.isArray(last?.content)
      ? last.content
          .filter((part) => part.type === "text")
          .map((part) => part.text ?? "")
          .join("")
      : (last?.content ?? "");
    expect(text.trim().length).toBeGreaterThan(0);
  });

  it("keeps the images beside the text when a message has both", async () => {
    const { fetchImpl, calls } = makeFake({ visionModel: "test-chat-model" });
    const handle = createGmAssistantHandler(imageEnv(), fetchImpl);
    const res = await handle(
      postChat({
        conversationId: CONVERSATION_ID,
        message: "What is this map?",
        imagePaths: [imagePath],
      }),
    );
    expect(res.status).toBe(200);
    await res.text();
    expect(userSavings(calls)[0]).toMatchObject({
      content: "What is this map?",
      image_paths: [imagePath],
    });
  });

  it("refuses an image outside the caller's own conversation folder", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      postChat({
        conversationId: CONVERSATION_ID,
        message: "Look at this",
        // Another GM's folder, and another conversation's folder: neither
        // is the caller's, so neither path may reach the message row.
        imagePaths: [
          `99999999-9999-4999-8999-999999999999/${CONVERSATION_ID}/map.png`,
          `${GM_ID}/44444444-4444-4444-8444-444444444444/map.png`,
        ],
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
    expect(userSavings(calls)).toEqual([]);
  });

  it("refuses a path that climbs out of the caller's own folder with dot segments", async () => {
    // The prefix alone would match a path that escapes the folder by
    // climbing out of it (#414): the segments must be exactly the caller,
    // the conversation and one file name.
    for (const imagePath of [
      `${GM_ID}/${CONVERSATION_ID}/../../99999999-9999-4999-8999-999999999999/x/map.png`,
      `${GM_ID}/${CONVERSATION_ID}/./map.png`,
      `${GM_ID}/${CONVERSATION_ID}/`,
    ]) {
      const { fetchImpl, calls } = makeFake({ visionModel: "test-chat-model" });
      const handle = createGmAssistantHandler(imageEnv(), fetchImpl);
      const res = await handle(
        postChat({ conversationId: CONVERSATION_ID, message: "hi", imagePaths: [imagePath] }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
      expect(
        calls.filter((call) => call.url.includes("/storage/v1/object/")),
      ).toEqual([]);
      expect(userSavings(calls)).toEqual([]);
    }
  });

  it("refuses a message with neither text nor images, and malformed image lists", async () => {
    for (const body of [
      { conversationId: CONVERSATION_ID, message: "   " },
      { conversationId: CONVERSATION_ID, message: "", imagePaths: [] },
      { conversationId: CONVERSATION_ID, message: "hi", imagePaths: "map.png" },
      { conversationId: CONVERSATION_ID, message: "hi", imagePaths: [7] },
    ]) {
      const { fetchImpl, calls } = makeFake();
      const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
      const res = await handle(postChat(body));
      expect(res.status).toBe(400);
      expect(userSavings(calls)).toEqual([]);
    }
  });
});
