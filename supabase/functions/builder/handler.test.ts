/**
 * Unit tests for the builder edge-function handler (ticket #316).
 *
 * Seam: the handler's HTTP boundary (Request in, Response out) with both
 * the PostgREST calls and the upstream model calls going through one
 * injected fetch (the GM assistant handler tests' stand-in, ticket #129).
 * What this catches: creator-only access, signed-out refusal, the
 * allowed-model gate, the ruleset summary sent instead of the full
 * content, history trimming, streamed replies saved with the creator's
 * message, and the generic-error contract. What it misses (covered by
 * live/browser tests later): the Deno wiring, real row-level security
 * and the real upstream.
 */
import { describe, expect, it } from "vitest";

import {
  createBuilderHandler,
  type BuilderEnv,
  type UpstreamFetch,
} from "./handler";
import { trimHistoryToContextLimit } from "./summary";
import { RULESET_SETTINGS } from "../shared/rulesetChanges";
import { mintRs256, testJwks } from "../gm-assistant/testTokens";

const CREATOR_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "99999999-9999-4999-8999-999999999999";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const RULESET_ID = "44444444-4444-4444-8444-444444444444";
const API_KEY = "sk-test-secret-KEY-abcdef123456";

function baseEnv(overrides: Partial<BuilderEnv> = {}): BuilderEnv {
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

function creatorToken(): string {
  return mintRs256({
    role: "authenticated",
    sub: CREATOR_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
}

/**
 * An invented Datasworn-shaped ruleset whose body texts carry SECRET
 * markers: the summary may name these objects but must never send their
 * text (or rows, descriptions) to the model.
 */
function fixtureContent(): Record<string, unknown> {
  return {
    _id: "starforged",
    type: "ruleset",
    title: "Starforged",
    rules: {
      stats: {
        edge: {
          label: "Edge",
          description: "SECRET_STAT_TEXT quickness",
        },
      },
      condition_meters: {
        health: {
          label: "Health",
          description: "SECRET_METER_TEXT punishment",
          shared: false,
          value: 0,
          min: 0,
          max: 5,
          rollable: true,
        },
      },
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    moves: {
      combat: {
        _id: "move_category:invented/combat",
        type: "move_category",
        name: "Combat",
        contents: {
          strike: {
            _id: "move:invented/combat/strike",
            type: "move",
            name: "Strike",
            text: "SECRET_MOVE_TEXT hit it",
          },
        },
        collections: {
          advanced: {
            _id: "move_category:invented/combat/advanced",
            type: "move_category",
            name: "Advanced",
            contents: {
              feint: {
                _id: "move:invented/combat/advanced/feint",
                type: "move",
                name: "Feint",
                text: "SECRET_MOVE_TEXT trick it",
              },
            },
            collections: {},
          },
        },
      },
    },
    oracles: {
      action: {
        _id: "oracle_collection:invented/action",
        type: "oracle_collection",
        oracle_type: "tables",
        name: "Action",
        contents: {
          explore: {
            _id: "oracle_rollable:invented/action/explore",
            type: "oracle_rollable",
            oracle_type: "table_text",
            name: "Explore an action",
            dice: "1d6",
            rows: [
              {
                _id: "oracle_rollable:invented/action/explore.0",
                roll: { min: 1, max: 6 },
                text: "SECRET_ORACLE_TEXT search",
              },
            ],
          },
        },
        collections: {},
      },
    },
    assets: {
      companions: {
        _id: "asset_collection:invented/companions",
        type: "asset_collection",
        name: "Companions",
        contents: {
          cat: {
            _id: "asset:invented/companions/cat",
            type: "asset",
            name: "Cat",
            description: "SECRET_ASSET_TEXT acat",
          },
        },
        collections: {},
      },
    },
  };
}

interface RecordedCall {
  url: string;
  method: string;
  authorization: string | null;
  apikey: string | null;
  body: unknown;
}

interface FakeOptions {
  conversation?: { id: string; ruleset_id: string; owner_id: string } | null;
  /** Creator/source overrides for the rulesets row; null hides the row. */
  creatorId?: string;
  source?: string;
  rulesetRow?: Record<string, unknown> | null;
  storedSettings?: Record<string, unknown>;
  history?: Array<{ role: string; content: string }>;
  savedModel?: string | null;
  models?: Array<Record<string, unknown>>;
  modelsStatus?: number;
  chatStatus?: number;
  chatChunks?: string[];
  chatDelayBetweenChunksMs?: number;
}

function makeFake(options: FakeOptions = {}): {
  fetchImpl: UpstreamFetch;
  calls: RecordedCall[];
  abortedUpstream: { current: boolean };
} {
  const calls: RecordedCall[] = [];
  const abortedUpstream = { current: false };
  const fetchImpl: UpstreamFetch = async (input, init = {}) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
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
    };
    calls.push(call);
    const signal = init.signal as AbortSignal | undefined;
    if (signal) {
      if (signal.aborted) {
        abortedUpstream.current = true;
      } else {
        signal.addEventListener("abort", () => {
          abortedUpstream.current = true;
        });
      }
    }
    if (url.includes("/rest/v1/")) {
      if (url.includes("builder_conversations")) {
        if (options.conversation === null) return Response.json([]);
        return Response.json([
          options.conversation ?? {
            id: CONVERSATION_ID,
            ruleset_id: RULESET_ID,
            owner_id: CREATOR_ID,
          },
        ]);
      }
      if (url.includes("/rulesets?")) {
        if (options.rulesetRow === null) return Response.json([]);
        return Response.json([
          options.rulesetRow ?? {
            id: RULESET_ID,
            name: "Frontier Voyages",
            creator: options.creatorId ?? CREATOR_ID,
            source: options.source ?? "user",
            content: fixtureContent(),
            settings: options.storedSettings ?? {
              actionTotalCap: 9,
              oracleThresholds: {
                chance: "oracle_rollable:invented/action/explore",
              },
            },
            copied_from: "starforged",
          },
        ]);
      }
      if (url.includes("builder_messages") && call.method === "GET") {
        const query = new URL(url).searchParams;
        const stored = [...(options.history ?? [])];
        if ((query.get("order") ?? "").startsWith("created_at.desc")) {
          stored.reverse();
        }
        const limit = Number(query.get("limit"));
        return Response.json(
          Number.isFinite(limit) && limit > 0
            ? stored.slice(0, limit)
            : stored,
        );
      }
      if (url.includes("builder_messages") && call.method === "POST") {
        return Response.json([{ id: "new-message-id" }], { status: 201 });
      }
      if (url.includes("builder_settings")) {
        if (options.savedModel) {
          return Response.json([{ model: options.savedModel }]);
        }
        return Response.json([]);
      }
      return Response.json([]);
    }
    if (url.endsWith("/models")) {
      const status = options.modelsStatus ?? 200;
      if (status !== 200) {
        return new Response(
          JSON.stringify({ error: { message: "upstream boom" } }),
          { status },
        );
      }
      return Response.json({
        data: options.models ?? [
          { id: "test-chat-model", context_length: 4096 },
          { id: "other-model" },
          { id: "third-model", context_length: 16384 },
        ],
      });
    }
    if (url.endsWith("/chat/completions")) {
      const status = options.chatStatus ?? 200;
      if (status !== 200) {
        return new Response(
          JSON.stringify({
            error: { message: "upstream boom", type: "server_error" },
          }),
          { status },
        );
      }
      const chunks = options.chatChunks ?? ["Hello", " there"];
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`,
              ),
            );
            if (options.chatDelayBetweenChunksMs) {
              await new Promise((resolve) =>
                setTimeout(resolve, options.chatDelayBetweenChunksMs),
              );
            }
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

function messageSaves(calls: RecordedCall[]): RecordedCall[] {
  return restCalls(calls).filter(
    (call) => call.url.includes("builder_messages") && call.method === "POST",
  );
}

function upstreamChatCall(calls: RecordedCall[]): RecordedCall | undefined {
  return calls.find((call) => call.url.endsWith("/chat/completions"));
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

function chatRequest(
  body: unknown,
  token: string | null = creatorToken(),
  signal?: AbortSignal,
): Request {
  return new Request("http://x/builder/chat", {
    method: "POST",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal,
  });
}

describe("builder handler access", () => {
  it("refuses a signed-out caller on chat and models with a generic message", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const chat = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }, null),
    );
    expect(chat.status).toBe(401);
    const chatBody = (await chat.json()) as {
      code: string;
      message: string;
      ref: string;
    };
    expect(chatBody.code).toBe("UNAUTHORIZED");
    expect(chatBody.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(chatBody.message).toBe("Sign in again and retry.");

    const models = await handle(
      new Request(`http://x/builder/models?rulesetId=${RULESET_ID}`),
    );
    expect(models.status).toBe(401);
    expect(await models.json()).toMatchObject({ code: "UNAUTHORIZED" });

    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("refuses a non-creator with a generic refusal and a correlation id", async () => {
    const { fetchImpl, calls } = makeFake({ creatorId: OTHER_ID });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as {
      code: string;
      message: string;
      ref: string;
    };
    expect(body.code).toBe("CONVERSATION_NOT_FOUND");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(JSON.stringify(body)).not.toContain(OTHER_ID);
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("hides a conversation the caller cannot read", async () => {
    const { fetchImpl } = makeFake({ conversation: null });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      code: "CONVERSATION_NOT_FOUND",
    });
  });

  it("refuses a non-creator on the models route", async () => {
    const { fetchImpl, calls } = makeFake({ creatorId: OTHER_ID });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request(`http://x/builder/models?rulesetId=${RULESET_ID}`, {
        headers: { Authorization: `Bearer ${creatorToken()}` },
      }),
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; ref: string };
    expect(body.code).toBe("FORBIDDEN");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(calls.some((call) => call.url.endsWith("/models"))).toBe(false);
  });

  it("rejects a models request with no ruleset id", async () => {
    const { fetchImpl } = makeFake();
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request("http://x/builder/models", {
        headers: { Authorization: `Bearer ${creatorToken()}` },
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("answers preflight only for the site's own origin", async () => {
    const { fetchImpl } = makeFake();
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const allowed = await handle(
      new Request("http://x/builder/chat", {
        method: "OPTIONS",
        headers: { Origin: "https://site.test" },
      }),
    );
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://site.test",
    );
    const denied = await handle(
      new Request("http://x/builder/chat", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.test" },
      }),
    );
    expect(denied.status).toBe(204);
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("builder models endpoint", () => {
  it("lists the allowed models with their context sizes and endpoint host", async () => {
    const { fetchImpl } = makeFake();
    const handle = createBuilderHandler(
      baseEnv({ allowedModels: " test-chat-model , third-model " }),
      fetchImpl,
    );
    const res = await handle(
      new Request(`http://x/builder/models?rulesetId=${RULESET_ID}`, {
        headers: { Authorization: `Bearer ${creatorToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      endpointHost: "llm.test",
      models: [
        { id: "test-chat-model", context_tokens: 4096 },
        { id: "third-model", context_tokens: 16384 },
      ],
    });
  });

  it("reports not set up when no endpoint is configured", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createBuilderHandler(baseEnv({ endpoint: "" }), fetchImpl);
    const res = await handle(
      new Request(`http://x/builder/models?rulesetId=${RULESET_ID}`, {
        headers: { Authorization: `Bearer ${creatorToken()}` },
      }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_SET_UP" });
    expect(calls.some((call) => call.url.endsWith("/models"))).toBe(false);
  });
});

describe("builder chat endpoint", () => {
  it("rejects invalid bodies", async () => {
    const { fetchImpl } = makeFake();
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    for (const body of [
      "not json",
      {},
      { conversationId: "nope", message: "hi" },
      { conversationId: CONVERSATION_ID, message: "   " },
      { conversationId: CONVERSATION_ID, message: "hi", model: 42 },
      { conversationId: CONVERSATION_ID, message: "hi", model: "  " },
    ]) {
      const res = await handle(chatRequest(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
    }
  });

  it("streams the reply and saves both messages with the caller JWT", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const request = chatRequest({
      conversationId: CONVERSATION_ID,
      message: "What moves do I have?",
    });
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
    const saves = messageSaves(calls);
    expect(saves).toHaveLength(2);
    expect(saves[0].body).toMatchObject({
      conversation_id: CONVERSATION_ID,
      role: "user",
      content: "What moves do I have?",
      stopped_partway: false,
    });
    expect(saves[1].body).toMatchObject({
      conversation_id: CONVERSATION_ID,
      role: "assistant",
      content: "Hello there",
      stopped_partway: false,
    });
    expect(upstreamChatCall(calls)?.authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("sends the ruleset summary, the conversation and the chosen model upstream", async () => {
    const { fetchImpl, calls } = makeFake({
      history: [
        { role: "user", content: "First question" },
        { role: "assistant", content: "First answer" },
      ],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Then what?",
        model: "third-model",
      }),
    );
    expect(res.status).toBe(200);
    await res.text();

    const upstream = upstreamChatCall(calls);
    expect((upstream?.body as { model: string }).model).toBe("third-model");
    const outgoing = (
      upstream?.body as { messages: Array<{ role: string; content: string }> }
    ).messages;
    expect(outgoing[0]).toMatchObject({ role: "system" });
    expect(outgoing[0].content).toContain("Frontier Voyages");

    const joined = outgoing.map((message) => message.content).join("\n");
    // Names and ids per collection, including the nested category.
    for (const expected of [
      "Combat",
      "move_category:invented/combat",
      "Strike",
      "move:invented/combat/strike",
      "Advanced",
      "move_category:invented/combat/advanced",
      "Feint",
      "move:invented/combat/advanced/feint",
      "Action",
      "oracle_collection:invented/action",
      "Explore an action",
      "oracle_rollable:invented/action/explore",
      "Companions",
      "asset_collection:invented/companions",
      "Cat",
      "asset:invented/companions/cat",
      "Edge",
      "edge",
      "Health",
      "health",
    ]) {
      expect(joined).toContain(expected);
    }
    // The full content never travels: no move text, oracle rows or
    // descriptions from the fixture.
    for (const secret of [
      "SECRET_MOVE_TEXT",
      "SECRET_ORACLE_TEXT",
      "SECRET_ASSET_TEXT",
      "SECRET_STAT_TEXT",
      "SECRET_METER_TEXT",
    ]) {
      expect(joined).not.toContain(secret);
    }
    // Every registered setting with its description; stored values where
    // present, resolved defaults where not.
    for (const setting of RULESET_SETTINGS) {
      expect(joined).toContain(setting.name);
      expect(joined).toContain(setting.description);
    }
    const lineFor = (name: string) =>
      joined.split("\n").find((line) => line.includes(name)) ?? "";
    expect(lineFor("actionTotalCap")).toContain("9");
    expect(lineFor("progressTracks")).toContain("Expedition");
    expect(lineFor("momentumBurn")).toContain("10");
    expect(lineFor("oracleThresholds")).toContain(
      "oracle_rollable:invented/action/explore",
    );

    expect(outgoing.slice(2)).toEqual([
      { role: "user", content: "First question" },
      { role: "assistant", content: "First answer" },
      { role: "user", content: "Then what?" },
    ]);
  });

  it("refuses a model outside the allowed list and never calls upstream chat", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createBuilderHandler(
      baseEnv({ allowedModels: "test-chat-model,third-model" }),
      fetchImpl,
    );
    for (const model of ["other-model", "nope-model"]) {
      const res = await handle(
        chatRequest({
          conversationId: CONVERSATION_ID,
          message: "hi",
          model,
        }),
      );
      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        code: string;
        message: string;
        ref: string;
      };
      expect(body.code).toBe("MODEL_NOT_ALLOWED");
      expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
      expect(JSON.stringify(body)).not.toContain(API_KEY);
    }
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("refuses a saved pick that is no longer on the allowed list", async () => {
    const { fetchImpl, calls } = makeFake({ savedModel: "retired-model" });
    const handle = createBuilderHandler(
      baseEnv({ allowedModels: "test-chat-model,third-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "MODEL_NOT_ALLOWED" });
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("uses the saved pick, and an explicit model over it", async () => {
    const saved = makeFake({ savedModel: "third-model" });
    const savedHandle = createBuilderHandler(baseEnv(), saved.fetchImpl);
    const savedRes = await savedHandle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(savedRes.status).toBe(200);
    await savedRes.text();
    expect(
      (upstreamChatCall(saved.calls)?.body as { model: string }).model,
    ).toBe("third-model");

    const explicit = makeFake({ savedModel: "third-model" });
    const explicitHandle = createBuilderHandler(baseEnv(), explicit.fetchImpl);
    const explicitRes = await explicitHandle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "hi",
        model: "other-model",
      }),
    );
    expect(explicitRes.status).toBe(200);
    await explicitRes.text();
    expect(
      (upstreamChatCall(explicit.calls)?.body as { model: string }).model,
    ).toBe("other-model");
  });

  it("uses the first allowed model when nothing is chosen", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createBuilderHandler(
      baseEnv({ allowedModels: "third-model,other-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    // The allow-list filters the endpoint's order, so other-model (listed
    // first upstream) wins.
    expect((upstreamChatCall(calls)?.body as { model: string }).model).toBe(
      "other-model",
    );
  });

  it("sends the newest 100 stored messages, oldest first", async () => {
    const history = Array.from({ length: 130 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `message ${index + 1}`,
    }));
    const { fetchImpl, calls } = makeFake({ history });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "latest" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const historyCall = calls.find(
      (call) =>
        call.url.includes("builder_messages") && call.method === "GET",
    );
    const query = new URL(historyCall?.url ?? "http://x").searchParams;
    expect(query.getAll("order")).toEqual(["created_at.desc,id.desc"]);
    expect(query.get("limit")).toBe("100");
    const outgoing = (
      upstreamChatCall(calls)?.body as {
        messages: Array<{ content: string }>;
      }
    ).messages;
    const sent = outgoing.slice(2, -1).map((message) => message.content);
    expect(sent).toHaveLength(100);
    expect(sent[0]).toBe("message 31");
    expect(sent[99]).toBe("message 130");
    expect(outgoing[outgoing.length - 1].content).toBe("latest");
  });

  it("trims the oldest history turns first when the conversation exceeds the chosen model's context limit", async () => {
    // Each turn is 8000 characters ≈ 2000 tokens; the chosen model allows
    // 5000, so the reserved prompt + summary + newest two turns fits but
    // all three turns would not. The oldest must be the one dropped
    // (decision #328), through the real chat entry point.
    const oldest = `oldest turn ${"x".repeat(8000)}`;
    const middle = `middle turn ${"y".repeat(8000)}`;
    const newest = `newest turn ${"z".repeat(8000)}`;
    const { fetchImpl, calls } = makeFake({
      history: [
        { role: "user", content: oldest },
        { role: "assistant", content: middle },
        { role: "user", content: newest },
      ],
      models: [{ id: "test-chat-model", context_length: 5000 }],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "latest" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const outgoing = (
      upstreamChatCall(calls)?.body as {
        messages: Array<{ role: string; content: string }>;
      }
    ).messages;
    expect(outgoing.slice(2)).toEqual([
      { role: "assistant", content: middle },
      { role: "user", content: newest },
      { role: "user", content: "latest" },
    ]);
  });

  it("reports not set up on chat when no endpoint is configured", async () => {
    const { fetchImpl } = makeFake();
    const handle = createBuilderHandler(baseEnv({ endpoint: "" }), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_SET_UP" });
  });

  it("cancels the upstream request when the browser aborts, keeping the partial", async () => {
    const { fetchImpl, calls, abortedUpstream } = makeFake({
      chatChunks: ["Part one ", "part two ", "part three"],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const controller = new AbortController();
    const res = await handle(
      chatRequest(
        { conversationId: CONVERSATION_ID, message: "tell me" },
        creatorToken(),
        controller.signal,
      ),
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
    const partial = messageSaves(calls).find(
      (call) => (call.body as { role: string }).role === "assistant",
    );
    expect((partial?.body as { stopped_partway: boolean }).stopped_partway).toBe(
      true,
    );
    expect(((partial?.body as { content: string }).content ?? "").length).toBeGreaterThan(0);
  });

  it("turns an upstream chat failure into a generic error", async () => {
    const { fetchImpl } = makeFake({ chatStatus: 429 });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; ref: string };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(JSON.stringify(body)).not.toContain(API_KEY);
  });
});

describe("builder history trimming", () => {
  const turns = [
    { role: "user" as const, content: "a".repeat(40) },
    { role: "assistant" as const, content: "b".repeat(40) },
    { role: "user" as const, content: "c".repeat(40) },
    { role: "assistant" as const, content: "d".repeat(40) },
  ];

  it("drops the oldest turns first until the history fits the token limit", () => {
    // Each turn is 40 characters ≈ 10 tokens; 20 reserved + 2 turns = 40
    // fits a limit of 45, all four (60) would not.
    expect(trimHistoryToContextLimit(turns, 45, 20)).toEqual(turns.slice(2));
  });

  it("keeps everything at an exact fit", () => {
    expect(trimHistoryToContextLimit(turns, 60, 20)).toEqual(turns);
  });

  it("keeps nothing when the reserved text alone fills the limit", () => {
    expect(trimHistoryToContextLimit(turns, 20, 20)).toEqual([]);
  });
});
