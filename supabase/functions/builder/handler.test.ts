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
import { describe, expect, it, vi } from "vitest";

import {
  createBuilderHandler,
  type BuilderEnv,
  type UpstreamFetch,
} from "./handler";
import { buildPlaysetSummary, trimHistoryToContextLimit } from "./summary";
import { RULESET_SETTINGS } from "../shared/rulesetChanges";
import { mintRs256, testJwks } from "../gm-assistant/testTokens";

const CREATOR_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "99999999-9999-4999-8999-999999999999";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const RULESET_ID = "44444444-4444-4444-8444-444444444444";
const PLAYSET_ID = "55555555-5555-4555-8555-555555555555";
const API_KEY = "sk-test-secret-KEY-abcdef123456";

function baseEnv(overrides: Partial<BuilderEnv> = {}): BuilderEnv {
  return {
    endpoint: "https://llm.test",
    apiKey: API_KEY,
    allowedModels: "",
    imageModels: "",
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
 * PNG-magic bytes padded to `size`, so an image fixture is a real
 * PNG by content, not just by name (#682): ticked images are typed
 * by their bytes now.
 */
function pngBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  return bytes;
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
  conversation?: {
    id: string;
    ruleset_id?: string | null;
    playset_id?: string | null;
    owner_id: string;
  } | null;
  /** Creator/source overrides for the rulesets row; null hides the row. */
  creatorId?: string;
  source?: string;
  rulesetRow?: Record<string, unknown> | null;
  /** Creator override for the playsets row; null hides the row. */
  playsetCreatorId?: string;
  playsetRow?: Record<string, unknown> | null;
  /** The playset's item names the summary reads (#378, #393), per table. */
  playsetLocations?: Array<Record<string, unknown>>;
  playsetNpcs?: Array<Record<string, unknown>>;
  playsetLore?: Array<Record<string, unknown>>;
  playsetRandomTables?: Array<Record<string, unknown>>;
  playsetChapters?: Array<Record<string, unknown>>;
  playsetScenes?: Array<Record<string, unknown>>;
  /** Status for the playset_locations read (#378); non-200 refuses the turn. */
  playsetLocationsStatus?: number;
  /** File names in the playset's builder folder the storage list returns (#383). */
  playsetUploadedImages?: string[];
  storedSettings?: Record<string, unknown>;
  history?: Array<{ role: string; content: string }>;
  savedModel?: string | null;
  /** The settings row returned for the caller, target columns included. */
  savedModelRow?: Record<string, unknown> | null;
  models?: Array<Record<string, unknown>>;
  modelsStatus?: number;
  chatStatus?: number;
  /** Per-model-call upstream statuses by call index (#591); a missing entry falls back to `chatStatus`. */
  chatStatuses?: number[];
  /** Per-model-call flags (#599): that call's 200 streaming body errors mid-read instead of closing. */
  chatStreamErrors?: boolean[];
  chatChunks?: string[];
  chatToolCalls?: Array<{
    index?: number;
    id?: string;
    name?: string;
    arguments: string;
  }>;
  /**
   * One scripted upstream reply per model call, in order (#326): the
   * tool loop's later calls answer differently from its first. Calls
   * past the end repeat the last scripted reply.
   */
  chatReplies?: Array<{
    chunks?: string[];
    toolCalls?: Array<{
      index?: number;
      id?: string;
      name?: string;
      arguments: string;
    }>;
  }>;
  /** Builder-document storage texts by path (#326), read with the caller's JWT. */
  documents?: Record<string, string>;
  /** Builder-image storage bytes by path (#382), read with the caller's JWT. */
  imageDocuments?: Record<string, Uint8Array>;
  chatDelayBetweenChunksMs?: number;
  /** Assistant message saves (a reply or a proposal) fail with a 500 (#592). */
  failAssistantMessageSaves?: boolean;
}

function makeFake(options: FakeOptions = {}): {
  fetchImpl: UpstreamFetch;
  calls: RecordedCall[];
  abortedUpstream: { current: boolean };
} {
  const calls: RecordedCall[] = [];
  const abortedUpstream = { current: false };
  let savedMessageCount = 0;
  let chatCallCount = 0;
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
      if (url.includes("/playsets?")) {
        if (options.playsetRow === null) return Response.json([]);
        return Response.json([
          options.playsetRow ?? {
            id: PLAYSET_ID,
            name: "Sunken Vale",
            creator: options.playsetCreatorId ?? CREATOR_ID,
          },
        ]);
      }
      // The playset's items (#378): the summary reads their names only.
      if (url.includes("/playset_locations?")) {
        return Response.json(options.playsetLocations ?? [], {
          status: options.playsetLocationsStatus ?? 200,
        });
      }
      if (url.includes("/playset_npcs?")) {
        return Response.json(options.playsetNpcs ?? []);
      }
      if (url.includes("/playset_lore?")) {
        return Response.json(options.playsetLore ?? []);
      }
      if (url.includes("/playset_random_tables?")) {
        return Response.json(options.playsetRandomTables ?? []);
      }
      if (url.includes("/playset_chapters?")) {
        return Response.json(options.playsetChapters ?? []);
      }
      if (url.includes("/playset_scenes?")) {
        return Response.json(options.playsetScenes ?? []);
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
        if (
          options.failAssistantMessageSaves &&
          (body as { role?: unknown } | undefined)?.role === "assistant"
        ) {
          return Response.json({ message: "save failed" }, { status: 500 });
        }
        savedMessageCount += 1;
        return Response.json([{ id: `saved-message-${savedMessageCount}` }], {
          status: 201,
        });
      }
      if (url.includes("builder_settings")) {
        if (options.savedModelRow) {
          return Response.json([options.savedModelRow]);
        }
        if (options.savedModel) {
          return Response.json([{ model: options.savedModel }]);
        }
        return Response.json([]);
      }
      return Response.json([]);
    }
    // Builder-document storage listing (#383): the fake stands in
    // for the bucket's own-folder rule, over the caller's JWT.
    if (
      url.includes("/storage/v1/object/list/builder-documents") &&
      call.method === "POST"
    ) {
      const listBody = call.body as {
        prefix?: unknown;
        limit?: unknown;
        offset?: unknown;
      } | null;
      const prefix = listBody?.prefix;
      if (
        prefix === `${CREATOR_ID}/playset-${PLAYSET_ID}` &&
        (call.authorization ?? "").length > "Bearer ".length
      ) {
        const offset = typeof listBody?.offset === "number" ? listBody.offset : 0;
        const limit =
          typeof listBody?.limit === "number" ? listBody.limit : 100;
        return Response.json(
          (options.playsetUploadedImages ?? [])
            .slice(offset, offset + limit)
            .map((name) => ({
              name,
              id: `id-${name}`,
              metadata: { size: 10 },
            })),
        );
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }
    // Builder-document storage (#326): the fake stands in for the
    // bucket's own-folder rule, so only the creator's documents come
    // back, and only with the caller's JWT (checked by the caller).
    const storageMarker = "/storage/v1/object/builder-documents/";
    if (url.includes(storageMarker)) {
      const path = url
        .slice(url.indexOf(storageMarker) + storageMarker.length)
        .split("/")
        .map((segment) => decodeURIComponent(segment))
        .join("/");
      const imageBytes = (options.imageDocuments ?? {})[path];
      if (
        imageBytes !== undefined &&
        path.startsWith(`${CREATOR_ID}/`) &&
        (call.authorization ?? "").length > "Bearer ".length
      ) {
        return new Response(imageBytes, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      const text = (options.documents ?? {})[path];
      if (
        text !== undefined &&
        path.startsWith(`${CREATOR_ID}/`) &&
        (call.authorization ?? "").length > "Bearer ".length
      ) {
        return new Response(text, {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        });
      }
      return Response.json({ error: "not found" }, { status: 404 });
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
      const replyIndex = chatCallCount;
      chatCallCount += 1;
      const status =
        options.chatStatuses?.[replyIndex] ?? options.chatStatus ?? 200;
      if (status !== 200) {
        return new Response(
          JSON.stringify({
            error: { message: "upstream boom", type: "server_error" },
          }),
          { status },
        );
      }
      const scriptedReply = options.chatReplies?.length
        ? options.chatReplies[
            Math.min(replyIndex, options.chatReplies.length - 1)
          ]
        : undefined;
      const chunks = scriptedReply?.chunks ?? options.chatChunks ?? ["Hello", " there"];
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          if (options.chatStreamErrors?.[replyIndex]) {
            controller.error(new Error("upstream connection reset"));
            return;
          }
          // A real fetch body errors when its signal aborts, so a
          // handler that aborts the upstream on a stream cancel
          // rejects its parked read with that abort (#601 review).
          if (signal?.aborted) {
            controller.error(signal.reason ?? new Error("AbortError"));
            return;
          }
          signal?.addEventListener(
            "abort",
            () => {
              try {
                controller.error(signal.reason ?? new Error("AbortError"));
              } catch {
                // Already closed or errored.
              }
            },
            { once: true },
          );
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
              if (signal?.aborted) return;
            }
          }
          // Scripted tool calls stream after the text chunks, their
          // arguments split across two deltas apiece (the pieces the
          // server must gather, as a real provider fragments them).
          for (const [position, toolCall] of (
            scriptedReply?.toolCalls ?? options.chatToolCalls ?? []
          ).entries()) {
            const index = toolCall.index ?? position;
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
                      function: {
                        name: toolCall.name ?? "propose_change",
                        arguments: piece,
                      },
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

function messageSaves(calls: RecordedCall[]): RecordedCall[] {
  return restCalls(calls).filter(
    (call) => call.url.includes("builder_messages") && call.method === "POST",
  );
}

function upstreamChatCall(calls: RecordedCall[]): RecordedCall | undefined {
  return calls.find((call) => call.url.endsWith("/chat/completions"));
}

function upstreamChatCalls(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.url.endsWith("/chat/completions"));
}

function storageCalls(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((call) =>
    call.url.includes("/storage/v1/object/builder-documents/"),
  );
}

/** The `tool` role messages one upstream chat call carried, as parsed JSON. */
function toolResultsOf(call: RecordedCall | undefined): unknown[] {
  const messages =
    (call?.body as { messages?: Array<{ role?: unknown; content?: unknown }> })
      ?.messages ?? [];
  return messages
    .filter((message) => message.role === "tool")
    .map((message) => {
      try {
        return JSON.parse(String(message.content));
      } catch {
        return message.content;
      }
    });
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

/** Every SSE data payload of a streamed reply, parsed, in arrival order. */
async function readSseEvents(
  res: Response,
): Promise<Array<Record<string, unknown>>> {
  const text = await res.text();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((payload) => payload !== "[DONE]")
    .map((payload) => JSON.parse(payload) as Record<string, unknown>);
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

  it("streams a reply to the playset's creator on a playset conversation (#487)", async () => {
    const { fetchImpl, calls } = makeFake({
      conversation: {
        id: CONVERSATION_ID,
        ruleset_id: null,
        playset_id: PLAYSET_ID,
        owner_id: CREATOR_ID,
      },
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Set up the vale.",
        targetKind: "playset",
      }),
    );
    expect(res.status).toBe(200);
    expect(await readSseContents(res)).toEqual(["Hello", " there"]);
    const upstream = upstreamChatCall(calls);
    expect(upstream).toBeDefined();
    const body = upstream?.body as {
      tools?: unknown;
      messages: Array<{ role?: unknown; content?: unknown }>;
    };
    // A playset target offers the playset proposal tool and document
    // reading (#378), never the ruleset change tool; the prompt names
    // the playset, never a ruleset.
    const toolNames = (
      body.tools as Array<{ function?: { name?: unknown } }> | undefined
    )?.map((tool) => tool.function?.name);
    expect(toolNames).toEqual(["propose_playset_item", "read_document"]);
    // The offered proposal tool names every kind the shared check
    // accepts (#393), with the new kinds' fields beside the old —
    // the model can only propose what this schema offers it.
    const proposalTool = (
      body.tools as Array<{
        function?: {
          name?: unknown;
          parameters?: {
            properties?: Record<string, { enum?: unknown }>;
          };
        };
      }> | undefined
    )?.find((tool) => tool.function?.name === "propose_playset_item");
    const proposalProperties = proposalTool?.function?.parameters?.properties;
    expect(proposalProperties?.kind?.enum).toEqual([
      "npc",
      "location",
      "lore",
      "random-table",
      "scene",
      "introduction",
    ]);
    expect(proposalProperties?.kind?.enum).not.toContain("plot-step");
    expect(Object.keys(proposalProperties ?? {})).toEqual(
      expect.arrayContaining([
        "dieSize",
        "rows",
        "title",
        "opening",
        "stakes",
        "intent",
        "introduction",
      ]),
    );
    expect(Object.keys(proposalProperties ?? {})).not.toContain("summary");
    expect(Object.keys(proposalProperties ?? {})).not.toContain("details");
    expect(JSON.stringify(body.messages)).toContain("Sunken Vale");
    expect(JSON.stringify(body.messages)).not.toContain("Frontier Voyages");
    // The creator's message and the reply are both saved.
    expect(messageSaves(calls)).toHaveLength(2);
  });

  it("uses the saved model pick only when it names this conversation's target (#487)", async () => {
    const playsetConversation = {
      id: CONVERSATION_ID,
      ruleset_id: null,
      playset_id: PLAYSET_ID,
      owner_id: CREATOR_ID,
    };

    // A pick saved for a ruleset is not the playset conversation's
    // pick: the server falls back to the first allowed model.
    const forRuleset = makeFake({
      conversation: playsetConversation,
      savedModelRow: {
        model: "other-model",
        ruleset_id: RULESET_ID,
        playset_id: null,
      },
    });
    const res1 = await createBuilderHandler(baseEnv(), forRuleset.fetchImpl)(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "hi",
        targetKind: "playset",
      }),
    );
    expect(res1.status).toBe(200);
    await res1.text();
    expect(
      (upstreamChatCall(forRuleset.calls)?.body as { model?: unknown })
        ?.model,
    ).toBe("test-chat-model");

    // A pick saved for this playset is used.
    const forPlayset = makeFake({
      conversation: playsetConversation,
      savedModelRow: {
        model: "other-model",
        ruleset_id: null,
        playset_id: PLAYSET_ID,
      },
    });
    const res2 = await createBuilderHandler(baseEnv(), forPlayset.fetchImpl)(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "hi",
        targetKind: "playset",
      }),
    );
    expect(res2.status).toBe(200);
    await res2.text();
    expect(
      (upstreamChatCall(forPlayset.calls)?.body as { model?: unknown })
        ?.model,
    ).toBe("other-model");
  });

  it("refuses anyone but the playset's creator with a generic refusal and a correlation id (#487)", async () => {
    const { fetchImpl, calls } = makeFake({
      conversation: {
        id: CONVERSATION_ID,
        ruleset_id: null,
        playset_id: PLAYSET_ID,
        owner_id: CREATOR_ID,
      },
      playsetCreatorId: OTHER_ID,
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "hi",
        targetKind: "playset",
      }),
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as {
      code: string;
      message: string;
      ref: string;
    };
    expect(body.code).toBe("CONVERSATION_NOT_FOUND");
    expect(body.message).toBe("That conversation was not found.");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(JSON.stringify(body)).not.toContain(OTHER_ID);
    expect(JSON.stringify(body)).not.toContain(PLAYSET_ID);
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("refuses a target kind that does not match the conversation, and an unknown kind (#487)", async () => {
    const { fetchImpl, calls } = makeFake({
      conversation: {
        id: CONVERSATION_ID,
        ruleset_id: null,
        playset_id: PLAYSET_ID,
        owner_id: CREATOR_ID,
      },
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);

    const mismatched = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "hi",
        targetKind: "ruleset",
      }),
    );
    expect(mismatched.status).toBe(404);
    expect(await mismatched.json()).toMatchObject({
      code: "CONVERSATION_NOT_FOUND",
    });

    const unknown = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "hi",
        targetKind: "campaign",
      }),
    );
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      code: "INVALID_REQUEST",
    });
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

  it("lists models for a playset's creator and refuses anyone else (#376)", async () => {
    const allowed = makeFake();
    const allowedHandle = createBuilderHandler(baseEnv(), allowed.fetchImpl);
    const res = await allowedHandle(
      new Request(`http://x/builder/models?playsetId=${PLAYSET_ID}`, {
        headers: { Authorization: `Bearer ${creatorToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      endpointHost: "llm.test",
      models: [
        { id: "test-chat-model", context_tokens: 4096, supports_images: false },
        { id: "other-model", context_tokens: 8192, supports_images: false },
        { id: "third-model", context_tokens: 16384, supports_images: false },
      ],
    });

    const refused = makeFake({ playsetCreatorId: OTHER_ID });
    const refusedHandle = createBuilderHandler(baseEnv(), refused.fetchImpl);
    const denied = await refusedHandle(
      new Request(`http://x/builder/models?playsetId=${PLAYSET_ID}`, {
        headers: { Authorization: `Bearer ${creatorToken()}` },
      }),
    );
    expect(denied.status).toBe(403);
    const body = (await denied.json()) as { code: string; ref: string };
    expect(body.code).toBe("FORBIDDEN");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(refused.calls.some((call) => call.url.endsWith("/models"))).toBe(
      false,
    );
  });

  it("rejects a models request naming both targets (#376)", async () => {
    const { fetchImpl } = makeFake();
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      new Request(
        `http://x/builder/models?rulesetId=${RULESET_ID}&playsetId=${PLAYSET_ID}`,
        {
          headers: { Authorization: `Bearer ${creatorToken()}` },
        },
      ),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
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
        { id: "test-chat-model", context_tokens: 4096, supports_images: false },
        { id: "third-model", context_tokens: 16384, supports_images: false },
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
      // A caller hang-up is the one failure that is never logged (#599).
      expect(logged).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("treats a cancelled response stream as a hang-up, not an upstream failure (#599)", async () => {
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
      const handle = createBuilderHandler(baseEnv(), fetchImpl);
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
      // A stream cancel is the caller hanging up: never logged (#599).
      expect(logged).toEqual([]);
      const partial = messageSaves(calls).find(
        (call) => (call.body as { role: string }).role === "assistant",
      );
      expect((partial?.body as { stopped_partway: boolean }).stopped_partway).toBe(
        true,
      );
      expect((partial?.body as { content: string }).content).toContain("Part one");
    } finally {
      errorSpy.mockRestore();
    }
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

describe("builder chat proposals (#319)", () => {
  const sneakMove = {
    _id: "move:invented/combat/sneak",
    type: "move",
    name: "Sneak",
    text: "Avoid it.",
  };
  const addSneakChange = {
    kind: "move",
    operation: "add",
    targetId: sneakMove._id,
    parentId: "move_category:invented/combat",
    object: sneakMove,
  };
  const escapeOracle = {
    _id: "oracle_rollable:invented/action/escape",
    type: "oracle_rollable",
    oracle_type: "table_text",
    name: "Escape an action",
    dice: "1d6",
    rows: [
      {
        _id: "oracle_rollable:invented/action/escape.0",
        roll: { min: 1, max: 6 },
        text: "Slip away",
      },
    ],
  };
  const addEscapeChange = {
    kind: "oracle-table",
    operation: "add",
    targetId: escapeOracle._id,
    parentId: "oracle_collection:invented/action",
    object: escapeOracle,
  };

  it("offers the model the propose_change tool in the chat request", async () => {
    const { fetchImpl, calls } = makeFake();
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();

    const upstream = upstreamChatCall(calls)?.body as {
      tools?: Array<{
        type?: unknown;
        function?: {
          name?: unknown;
          parameters?: {
            required?: unknown;
            properties?: Record<string, unknown>;
          };
        };
      }>;
    };
    expect(upstream.tools).toHaveLength(2);
    expect(upstream.tools?.[0]?.type).toBe("function");
    expect(upstream.tools?.[0]?.function?.name).toBe("propose_change");
    const parameters = upstream.tools?.[0]?.function?.parameters;
    expect(parameters?.required).toEqual(
      expect.arrayContaining(["kind", "operation", "targetId"]),
    );
    expect(parameters?.properties).toMatchObject({
      kind: {},
      operation: {},
      targetId: {},
      parentId: {},
      object: {},
      value: {},
    });
    // The document tool (#326) is offered beside it: one piece of a
    // ticked document per call. A ruleset target offers no playset
    // proposal tool (#378).
    expect(upstream.tools?.[1]?.function?.name).toBe("read_document");
    expect(
      upstream.tools?.some(
        (tool) => tool.function?.name === "propose_playset_item",
      ),
    ).toBe(false);
    const readParameters = upstream.tools?.[1]?.function?.parameters;
    expect(readParameters?.required).toEqual(
      expect.arrayContaining(["documentId", "piece"]),
    );
  });

  it("saves a valid tool call as a pending proposal and sends a proposal event", async () => {
    const { fetchImpl, calls } = makeFake({
      chatChunks: ["Adding a move."],
      chatToolCalls: [{ arguments: JSON.stringify(addSneakChange) }],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Add a sneak move",
      }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events[0]).toEqual({ content: "Adding a move." });
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      type: "proposal",
      change: addSneakChange,
    });

    const saves = messageSaves(calls);
    expect(saves).toHaveLength(2);
    const proposalSave = saves[1];
    expect(proposalSave.body).toMatchObject({
      conversation_id: CONVERSATION_ID,
      role: "assistant",
      content: "Adding a move.",
      stopped_partway: false,
      proposal_state: "pending",
      proposal: { change: addSneakChange },
    });
    // The event names the saved proposal row (the creator message
    // saved first, so the proposal row is the second save).
    expect((events[1] as { messageId?: unknown }).messageId).toBe(
      "saved-message-2",
    );
  });

  it("saves a proposal naming a missing category as invalid and sends an invalid-proposal event naming the problem", async () => {
    const missingChange = {
      ...addSneakChange,
      parentId: "move_category:invented/missing",
    };
    const { fetchImpl, calls } = makeFake({
      chatChunks: ["Adding a move."],
      chatToolCalls: [{ arguments: JSON.stringify(missingChange) }],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Add a sneak move",
      }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      type: "invalid-proposal",
      messageId: "saved-message-2",
      change: missingChange,
    });
    expect(String((events[1] as { problem?: unknown }).problem)).toContain(
      "move_category:invented/missing",
    );
    expect(String((events[1] as { problem?: unknown }).problem)).toContain(
      "was not found",
    );

    const saves = messageSaves(calls);
    expect(saves).toHaveLength(2);
    expect(saves[1].body).toMatchObject({
      role: "assistant",
      proposal_state: "invalid",
      proposal: { change: missingChange },
    });
    expect(
      String(
        (
          saves[1].body as {
            proposal?: { problem?: unknown };
          }
        ).proposal?.problem,
      ),
    ).toContain("move_category:invented/missing");
  });

  it("streams text and two tool calls in one reply in order, saving each proposal", async () => {
    const { fetchImpl, calls } = makeFake({
      chatChunks: ["Two changes coming."],
      chatToolCalls: [
        { arguments: JSON.stringify(addSneakChange) },
        { arguments: JSON.stringify(addEscapeChange) },
      ],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Add a move and a table",
      }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events).toHaveLength(3);
    expect(events[0]).toEqual({ content: "Two changes coming." });
    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: addSneakChange,
    });
    expect(events[2]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-3",
      change: addEscapeChange,
    });

    const saves = messageSaves(calls);
    expect(saves).toHaveLength(3);
    expect(saves[1].body).toMatchObject({
      role: "assistant",
      content: "Two changes coming.",
      proposal_state: "pending",
      proposal: { change: addSneakChange },
    });
    expect(saves[2].body).toMatchObject({
      role: "assistant",
      content: "Two changes coming.",
      proposal_state: "pending",
      proposal: { change: addEscapeChange },
    });
  });

  it("saves a tool call whose arguments are not JSON as an invalid proposal", async () => {
    const { fetchImpl, calls } = makeFake({
      chatChunks: [],
      chatToolCalls: [{ arguments: "{not json" }],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "invalid-proposal",
      // What the call carried rides along raw when it is not JSON.
      change: "{not json",
    });
    expect(String((events[0] as { problem?: unknown }).problem)).toContain(
      "not valid JSON",
    );

    const saves = messageSaves(calls);
    expect(saves).toHaveLength(2);
    expect(saves[1].body).toMatchObject({
      role: "assistant",
      proposal_state: "invalid",
      proposal: { change: "{not json" },
    });
  });

  it("saves a tool call whose arguments are valid JSON but not a change object as an invalid proposal", async () => {
    const { fetchImpl, calls } = makeFake({
      chatChunks: [],
      chatToolCalls: [{ arguments: "[]" }],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events[0]).toMatchObject({
      type: "invalid-proposal",
      change: [],
    });
    expect(String((events[0] as { problem?: unknown }).problem)).toContain(
      "must be a change object",
    );
    const saves = messageSaves(calls);
    expect(saves[1].body).toMatchObject({
      role: "assistant",
      proposal_state: "invalid",
      proposal: { change: [] },
    });
  });

  it("sends a multi-proposal reply's duplicated text to the model only once", async () => {
    // A reply with two proposals saved one row per proposal, each
    // carrying the reply text; the next turn's history (the duplicate
    // assistant rows below) must read as the single reply it was.
    const { fetchImpl, calls } = makeFake({
      history: [
        { role: "user", content: "Add things" },
        { role: "assistant", content: "Two changes coming." },
        { role: "assistant", content: "Two changes coming." },
      ],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "More?" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const outgoing = (
      upstreamChatCall(calls)?.body as {
        messages: Array<{ role: string; content: string }>;
      }
    ).messages;
    expect(outgoing.slice(2)).toEqual([
      { role: "user", content: "Add things" },
      { role: "assistant", content: "Two changes coming." },
      { role: "user", content: "More?" },
    ]);
  });

  it("ignores a tool call that is not propose_change and saves the text reply as before", async () => {
    const { fetchImpl, calls } = makeFake({
      chatToolCalls: [{ name: "some_other_tool", arguments: "{}" }],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events).toEqual([{ content: "Hello" }, { content: " there" }]);

    const saves = messageSaves(calls);
    expect(saves).toHaveLength(2);
    expect(saves[1].body).toMatchObject({
      role: "assistant",
      content: "Hello there",
    });
    expect("proposal_state" in (saves[1].body as Record<string, unknown>)).toBe(
      false,
    );
    expect("proposal" in (saves[1].body as Record<string, unknown>)).toBe(
      false,
    );
  });
});

describe("builder chat playset proposals (#378)", () => {
  const playsetConversation = {
    id: CONVERSATION_ID,
    ruleset_id: null,
    playset_id: PLAYSET_ID,
    owner_id: CREATOR_ID,
  };

  const npcProposal = {
    kind: "npc",
    name: "Mara Fenwick",
    voice: "Low and unhurried; calls everyone 'love'.",
    gmDetails: {
      goal: "Keep the lantern lit through the fog.",
      role: "Harbour guide",
      descriptor: "Weather-beaten, one blind eye.",
      firstLook: "A lantern over one shoulder.",
      revealedAspect: "She was once a pirate.",
    },
    notes: {
      public: "# Mara\n\nGuides ships in at dusk.",
      gmOnly: "She is secretly working for the **harbourmaster**.",
    },
  };

  const locationProposal = {
    kind: "location",
    name: "Lantern Market",
    gmDetails: {
      descriptor: "A night market strung with lanterns.",
      trouble: "The fog takes a stall a night.",
      locationFeatures: "Old lighthouse above the stalls.",
    },
    notes: {
      public: "Stalls and lanterns.",
      gmOnly: "The **fog** is deliberate.",
    },
  };

  const loreProposal = {
    kind: "lore",
    name: "The Drowning",
    notes: {
      public: "The vale drowned a generation ago.",
      gmOnly: "The bell still rings under the water.",
    },
  };

  const randomTableProposal = {
    kind: "random-table",
    name: "Weather Omens",
    dieSize: 6,
    rows: [
      { low: 1, high: 2, result: "Fog closes in." },
      { low: 3, high: 6, result: "The bell tolls." },
    ],
  };

  const sceneProposal = {
    kind: "scene",
    title: "Find the drowned bell",
    opening: "The tolling rolls up from under the lake.",
    stakes: "The vale drowns again if the bell is not raised.",
    intent: "The party follows the tolling under the lake.",
    notes: "The bell rings only at dusk.",
  };

  const introductionProposal = {
    kind: "introduction",
    introduction:
      "# The Sunken Vale\n\nA vale drowned a generation ago, still tolling under the water.",
  };

  async function runPlaysetChat(
    fakeOptions: Parameters<typeof makeFake>[0],
    message = "Set up the vale.",
  ) {
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      ...fakeOptions,
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message,
        targetKind: "playset",
      }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    return { calls, events };
  }

  it("builds the playset context from the playset's location, NPC, lore, random table and chapter and scene names", async () => {
    const { calls } = await runPlaysetChat({
      playsetLocations: [{ name: "Lantern Market" }],
      playsetNpcs: [{ name: "Mara Fenwick" }],
      playsetLore: [{ name: "The Drowning" }],
      playsetRandomTables: [{ name: "Weather Omens" }],
      playsetChapters: [
        { id: "chapter-arrival", title: "Arrival" },
        { id: "chapter-deepening", title: "The Deepening" },
      ],
      playsetScenes: [
        { chapter_id: "chapter-arrival", title: "The harbour at dusk" },
        { chapter_id: "chapter-arrival", title: "Ring the bell" },
        { chapter_id: "chapter-deepening", title: "Into the drowned vault" },
      ],
    });

    const upstream = upstreamChatCall(calls)?.body as {
      messages: Array<{ role?: unknown; content?: unknown }>;
    };
    const sent = JSON.stringify(upstream.messages);
    expect(sent).toContain("Sunken Vale");
    expect(sent).toContain("Lantern Market");
    expect(sent).toContain("Mara Fenwick");
    expect(sent).toContain("The Drowning");
    expect(sent).toContain("Weather Omens");
    expect(sent).toContain("Arrival");
    expect(sent).toContain("The harbour at dusk");
    expect(sent).toContain("Ring the bell");
    expect(sent).toContain("The Deepening");
    expect(sent).toContain("Into the drowned vault");
    // Chapters and their scenes travel in story order, and no
    // plot step is named anywhere the model is sent.
    const order = [
      "Arrival",
      "The harbour at dusk",
      "Ring the bell",
      "The Deepening",
      "Into the drowned vault",
    ].map((text) => sent.indexOf(text));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(sent.toLowerCase()).not.toContain("plot step");
    expect(sent).not.toContain("Frontier Voyages");
    // The item tables were read for this playset, with the caller's JWT.
    expect(
      calls.some(
        (call) =>
          call.url.includes("/playset_locations?") &&
          call.url.includes(PLAYSET_ID),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.includes("/playset_npcs?") && call.url.includes(PLAYSET_ID),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.includes("/playset_lore?") && call.url.includes(PLAYSET_ID),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.includes("/playset_random_tables?") &&
          call.url.includes(PLAYSET_ID),
      ),
    ).toBe(true);
    // The security module reads chapter and scene titles (in story
    // order), and reads no plot steps at all.
    expect(
      calls.some(
        (call) =>
          call.url.includes("/playset_chapters?") &&
          call.url.includes(PLAYSET_ID) &&
          call.url.includes("select=id,title") &&
          call.url.includes("order=sort_order.asc"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.includes("/playset_scenes?") &&
          call.url.includes(PLAYSET_ID) &&
          call.url.includes("select=chapter_id,title") &&
          call.url.includes("order=sort_order.asc"),
      ),
    ).toBe(true);
    expect(
      calls.some((call) => call.url.includes("/playset_plot_steps?")),
    ).toBe(false);
  });

  it("saves a scripted NPC proposal as pending and sends a proposal event", async () => {
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is Mara."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(npcProposal),
        },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({ content: "Here is Mara." });
    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: npcProposal,
    });

    const saves = messageSaves(calls);
    expect(saves).toHaveLength(2);
    expect(saves[1].body).toMatchObject({
      role: "assistant",
      content: "Here is Mara.",
      proposal_state: "pending",
      proposal: { change: npcProposal },
    });
  });

  it("saves a scripted location proposal as pending", async () => {
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is the market."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(locationProposal),
        },
      ],
    });
    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: locationProposal,
    });
    expect(messageSaves(calls)[1].body).toMatchObject({
      proposal_state: "pending",
      proposal: { change: locationProposal },
    });
  });

  it("lists the uploaded images in the playset context and saves a scripted location naming one as pending (#383)", async () => {
    const locationWithMap = {
      ...locationProposal,
      mapBackgroundImageFilename: "harbour-map.png",
    };
    const { calls, events } = await runPlaysetChat({
      playsetUploadedImages: ["harbour-map.png", "invented-adventure.md"],
      chatChunks: ["Here is the mapped market."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(locationWithMap),
        },
      ],
    });

    const upstream = upstreamChatCall(calls)?.body as {
      messages: Array<{ role?: unknown; content?: unknown }>;
    };
    const sent = JSON.stringify(upstream.messages);
    expect(sent).toContain("harbour-map.png");
    expect(sent).not.toContain("invented-adventure.md");

    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: locationWithMap,
    });
    expect(messageSaves(calls)[1].body).toMatchObject({
      proposal_state: "pending",
      proposal: { change: locationWithMap },
    });
  });

  it("saves a scripted lore proposal as pending", async () => {
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is the lore."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(loreProposal),
        },
      ],
    });
    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: loreProposal,
    });
    expect(messageSaves(calls)[1].body).toMatchObject({
      proposal_state: "pending",
      proposal: { change: loreProposal },
    });
  });

  it("saves a scripted random table proposal as pending", async () => {
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is the weather table."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(randomTableProposal),
        },
      ],
    });
    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: randomTableProposal,
    });
    expect(messageSaves(calls)[1].body).toMatchObject({
      proposal_state: "pending",
      proposal: { change: randomTableProposal },
    });
  });

  it("saves a scripted scene proposal as pending", async () => {
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is the first scene."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(sceneProposal),
        },
      ],
    });
    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: sceneProposal,
    });
    expect(messageSaves(calls)[1].body).toMatchObject({
      proposal_state: "pending",
      proposal: { change: sceneProposal },
    });
  });

  it("saves a scripted introduction proposal as pending", async () => {
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is the introduction."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(introductionProposal),
        },
      ],
    });
    expect(events[1]).toMatchObject({
      type: "proposal",
      messageId: "saved-message-2",
      change: introductionProposal,
    });
    expect(messageSaves(calls)[1].body).toMatchObject({
      proposal_state: "pending",
      proposal: { change: introductionProposal },
    });
  });

  it("saves a random table proposal with a gap as invalid, naming the gap", async () => {
    const gappedTable = {
      kind: "random-table",
      name: "Weather Omens",
      dieSize: 6,
      rows: [
        { low: 1, high: 2, result: "Fog closes in." },
        { low: 4, high: 6, result: "The bell tolls." },
      ],
    };
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is the weather table."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(gappedTable),
        },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      type: "invalid-proposal",
      messageId: "saved-message-2",
      change: gappedTable,
    });
    expect(String((events[1] as { problem?: unknown }).problem)).toContain(
      "Gap",
    );
    expect(String((events[1] as { problem?: unknown }).problem)).toContain(
      "3",
    );

    const saves = messageSaves(calls);
    expect(saves[1].body).toMatchObject({
      proposal_state: "invalid",
      proposal: { change: gappedTable },
    });
    expect(
      String(
        (saves[1].body as { proposal?: { problem?: unknown } }).proposal
          ?.problem,
      ),
    ).toContain("Gap");
  });

  it("saves a location proposal missing its name as invalid, naming the problem", async () => {
    const nameless = {
      kind: "location",
      gmDetails: { descriptor: "A night market." },
      notes: { public: "Stalls." },
    };
    const { calls, events } = await runPlaysetChat({
      chatChunks: ["Here is a location."],
      chatToolCalls: [
        {
          name: "propose_playset_item",
          arguments: JSON.stringify(nameless),
        },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      type: "invalid-proposal",
      messageId: "saved-message-2",
      change: nameless,
    });
    expect(String((events[1] as { problem?: unknown }).problem)).toContain(
      "name",
    );

    const saves = messageSaves(calls);
    expect(saves).toHaveLength(2);
    expect(saves[1].body).toMatchObject({
      proposal_state: "invalid",
      proposal: { change: nameless },
    });
    expect(
      String(
        (saves[1].body as { proposal?: { problem?: unknown } }).proposal
          ?.problem,
      ),
    ).toContain("name");
  });

  it("reads a piece of a playset document through read_document", async () => {
    const docPath = `${CREATOR_ID}/playset-${PLAYSET_ID}/vale.md`;
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      documents: { [docPath]: "# The vale\n\nA drowned vale." },
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-read-0",
              name: "read_document",
              arguments: JSON.stringify({ documentId: docPath, piece: 0 }),
            },
          ],
        },
        { chunks: ["I read the vale."], toolCalls: [] },
      ],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const request = chatRequest({
      conversationId: CONVERSATION_ID,
      message: "Set up the vale from my document.",
      targetKind: "playset",
      documentIds: [docPath],
    });
    const authorization = request.headers.get("Authorization");
    const res = await handle(request);
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events).toEqual([{ content: "I read the vale." }]);

    const chats = upstreamChatCalls(calls);
    expect(chats).toHaveLength(2);
    const results = toolResultsOf(chats[1]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      documentId: docPath,
      piece: 0,
      pieceCount: 1,
      text: "# The vale\n\nA drowned vale.",
    });
    // The prompt names the ticked document so the model can address it.
    expect(JSON.stringify(chats[0].body)).toContain(docPath);
    const stored = storageCalls(calls);
    expect(stored.length).toBeGreaterThan(0);
    for (const call of stored) {
      expect(call.url).toContain(`/playset-${PLAYSET_ID}/`);
      expect(call.authorization).toBe(authorization);
    }
  });

  it("does not serve a ticked playset image as a document piece", async () => {
    const imagePath = `${CREATOR_ID}/playset-${PLAYSET_ID}/map.png`;
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      models: [
        { id: "test-chat-model", context_length: 4096 },
        { id: "vision-model", context_length: 8192 },
      ],
      imageDocuments: {
        [imagePath]: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      },
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-read-0",
              name: "read_document",
              arguments: JSON.stringify({ documentId: imagePath, piece: 0 }),
            },
          ],
        },
        { chunks: ["That is an image."], toolCalls: [] },
      ],
    });
    const handle = createBuilderHandler(
      baseEnv({ imageModels: "vision-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Use my map image.",
        targetKind: "playset",
        model: "vision-model",
        documentIds: [imagePath],
      }),
    );
    expect(res.status).toBe(200);
    await res.text();

    const chats = upstreamChatCalls(calls);
    // The image is not listed for reading and reading it as a document
    // piece fetches nothing (#382): it travels as image input instead,
    // so its path never appears in the prompt the model receives.
    expect(JSON.stringify(chats[0].body)).not.toContain(imagePath);
    expect(JSON.stringify(chats[0].body)).toContain(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    expect(toolResultsOf(chats[1])).toEqual([
      { error: "Document not found." },
    ]);
    // The one storage read is the image itself, loaded for image input.
    expect(storageCalls(calls)).toHaveLength(1);
  });

  it("sends a ticked image as image input to an image-capable model (#382)", async () => {
    const imagePath = `${CREATOR_ID}/playset-${PLAYSET_ID}/map.png`;
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      models: [
        { id: "test-chat-model", context_length: 4096 },
        { id: "vision-model", context_length: 8192 },
      ],
      imageDocuments: {
        [imagePath]: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      },
    });
    const handle = createBuilderHandler(
      baseEnv({ imageModels: " vision-model " }),
      fetchImpl,
    );
    const request = chatRequest({
      conversationId: CONVERSATION_ID,
      message: "What does my map show?",
      targetKind: "playset",
      model: "vision-model",
      documentIds: [imagePath],
    });
    const authorization = request.headers.get("Authorization");
    const res = await handle(request);
    expect(res.status).toBe(200);
    await res.text();

    const chat = upstreamChatCall(calls);
    expect(chat?.body).toMatchObject({ model: "vision-model" });
    const messages = (chat?.body as { messages?: unknown[] }).messages ?? [];
    const userMessage = messages[messages.length - 1] as {
      role?: unknown;
      content?: unknown;
    };
    expect(userMessage.role).toBe("user");
    expect(userMessage.content).toEqual([
      { type: "text", text: "What does my map show?" },
      {
        type: "image_url",
        image_url: { url: "data:image/png;base64,iVBORw0KGgo=" },
      },
    ]);
    // The image was read from storage with the caller's own JWT, from
    // this playset's folder only.
    const stored = storageCalls(calls);
    expect(stored).toHaveLength(1);
    expect(stored[0].url).toContain(`/playset-${PLAYSET_ID}/map.png`);
    expect(stored[0].authorization).toBe(authorization);
    expect(messageSaves(calls)).toHaveLength(2);
  });

  it("refuses a ticked image with a text-only model and sends nothing upstream (#382)", async () => {
    const imagePath = `${CREATOR_ID}/playset-${PLAYSET_ID}/map.png`;
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      models: [
        { id: "test-chat-model", context_length: 4096 },
        { id: "vision-model", context_length: 8192 },
      ],
      imageDocuments: {
        [imagePath]: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      },
    });
    const handle = createBuilderHandler(
      baseEnv({ imageModels: "vision-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "What does my map show?",
        targetKind: "playset",
        model: "test-chat-model",
        documentIds: [imagePath],
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      code: "IMAGE_MODEL_REQUIRED",
      message: "Pick a model that can see images.",
    });
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
    expect(storageCalls(calls)).toHaveLength(0);
  });

  it("refuses a ticked image over the per-image size bound with a clear 4xx (#682)", async () => {
    const imagePath = `${CREATOR_ID}/playset-${PLAYSET_ID}/huge.png`;
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      models: [
        { id: "test-chat-model", context_length: 4096 },
        { id: "vision-model", context_length: 8192 },
      ],
      imageDocuments: {
        [imagePath]: pngBytes(10 * 1024 * 1024 + 1),
      },
    });
    const handle = createBuilderHandler(
      baseEnv({ imageModels: "vision-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "What does my map show?",
        targetKind: "playset",
        model: "vision-model",
        documentIds: [imagePath],
      }),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: "INVALID_IMAGES",
      message: expect.stringContaining("10 MB"),
    });
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("refuses ticked images whose total size passes the turn bound with a clear 4xx (#682)", async () => {
    const imagePaths = ["a.png", "b.png", "c.png"].map(
      (name) => `${CREATOR_ID}/playset-${PLAYSET_ID}/${name}`,
    );
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      models: [
        { id: "test-chat-model", context_length: 4096 },
        { id: "vision-model", context_length: 8192 },
      ],
      imageDocuments: Object.fromEntries(
        imagePaths.map((path) => [path, pngBytes(9 * 1024 * 1024)]),
      ),
    });
    const handle = createBuilderHandler(
      baseEnv({ imageModels: "vision-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "What do my maps show?",
        targetKind: "playset",
        model: "vision-model",
        documentIds: imagePaths,
      }),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: "INVALID_IMAGES",
      message: expect.stringContaining("25 MB"),
    });
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("refuses a ticked image whose bytes are not a known image type with a clear 4xx (#682)", async () => {
    const imagePath = `${CREATOR_ID}/playset-${PLAYSET_ID}/map.png`;
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      models: [
        { id: "test-chat-model", context_length: 4096 },
        { id: "vision-model", context_length: 8192 },
      ],
      imageDocuments: {
        [imagePath]: new TextEncoder().encode("this is not an image"),
      },
    });
    const handle = createBuilderHandler(
      baseEnv({ imageModels: "vision-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "What does my map show?",
        targetKind: "playset",
        model: "vision-model",
        documentIds: [imagePath],
      }),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: "INVALID_IMAGES",
      message: expect.stringContaining("PNG, JPEG or WebP"),
    });
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("marks only the configured image-capable models in the models list (#382)", async () => {
    const { fetchImpl } = makeFake({
      models: [
        { id: "test-chat-model", context_length: 4096 },
        { id: "vision-model", context_length: 8192 },
      ],
    });
    const handle = createBuilderHandler(
      baseEnv({ imageModels: "vision-model" }),
      fetchImpl,
    );
    const res = await handle(
      new Request(`http://x/builder/models?playsetId=${PLAYSET_ID}`, {
        headers: { Authorization: `Bearer ${creatorToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      endpointHost: "llm.test",
      models: [
        { id: "test-chat-model", context_tokens: 4096, supports_images: false },
        { id: "vision-model", context_tokens: 8192, supports_images: true },
      ],
    });
  });

  it("refuses the turn when the playset's items cannot be read", async () => {
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      playsetLocationsStatus: 500,
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Set up the vale.",
        targetKind: "playset",
      }),
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "UPSTREAM_ERROR" });
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("answers a failed playset items read with a generic message and a reference, naming no detail", async () => {
    const { fetchImpl, calls } = makeFake({
      conversation: playsetConversation,
      playsetLocationsStatus: 503,
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Set up the vale.",
        targetKind: "playset",
      }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as {
      code: string;
      message: string;
      ref: string;
    };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(body.message).toBe("The builder request failed.");
    expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
    expect(JSON.stringify(body)).not.toContain("playset_locations");
    expect(JSON.stringify(body)).not.toContain("503");
    expect(upstreamChatCall(calls)).toBeUndefined();
    expect(messageSaves(calls)).toHaveLength(0);
  });

  it("lists no line for a blank item name and none yet for an empty kind", () => {
    const summary = buildPlaysetSummary(
      { id: PLAYSET_ID, name: "Sunken Vale" },
      {
        locations: ["  ", "Lantern Market"],
        npcs: [],
        lore: [" "],
        randomTables: ["Weather Omens"],
        chapters: [
          { title: "Arrival", scenes: ["The harbour at dusk", "  "] },
          { title: "The Deepening", scenes: [] },
        ],
        uploadedImages: ["harbour-map.png"],
      },
    );
    expect(summary).toContain("- Lantern Market");
    expect(summary).not.toContain("- \n");
    expect(summary).toContain("NPCs:\n- none yet");
    expect(summary).toContain("Lore:\n- none yet");
    expect(summary).toContain("Random tables:\n- Weather Omens");
    expect(summary).toContain(
      "Chapters:\n- Arrival\n  - The harbour at dusk\n- The Deepening\n  - none yet",
    );
    expect(summary).toContain("Uploaded images:\n- harbour-map.png");
  });

  it("saves a playset proposal whose arguments are not JSON as invalid", async () => {
    const { calls, events } = await runPlaysetChat({
      chatChunks: [],
      chatToolCalls: [
        { name: "propose_playset_item", arguments: "{not json" },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "invalid-proposal",
      messageId: "saved-message-2",
      change: "{not json",
    });
    expect(String((events[0] as { problem?: unknown }).problem)).toContain(
      "propose_playset_item",
    );
    expect(String((events[0] as { problem?: unknown }).problem)).toContain(
      "not valid JSON",
    );
    expect(messageSaves(calls)[1].body).toMatchObject({
      proposal_state: "invalid",
      proposal: { change: "{not json" },
    });
  });

  it("saves a playset proposal with no arguments as invalid", async () => {
    const { events } = await runPlaysetChat({
      chatChunks: [],
      chatToolCalls: [{ name: "propose_playset_item", arguments: "" }],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "invalid-proposal",
      change: "",
    });
    expect(String((events[0] as { problem?: unknown }).problem)).toContain(
      "had no arguments",
    );
  });
});

describe("builder chat document reading (#326)", () => {
  const DOC_PATH = `${CREATOR_ID}/${RULESET_ID}/long-rules.md`;
  const OTHER_DOC_PATH = `${OTHER_ID}/${RULESET_ID}/long-rules.md`;
  const UNTICKED_DOC_PATH = `${CREATOR_ID}/${RULESET_ID}/unticked.md`;
  // Three pieces: two full 12,000-character pieces and a short tail.
  const LONG_TEXT = `${"a".repeat(12000)}${"b".repeat(12000)}${"c".repeat(100)}`;

  const readReply = (documentId: string, piece: number, id: string) => ({
    chunks: [] as string[],
    toolCalls: [
      {
        id,
        name: "read_document",
        arguments: JSON.stringify({ documentId, piece }),
      },
    ],
  });

  it("reads a three-piece document through three tool calls in one reply, then answers", async () => {
    const { fetchImpl, calls } = makeFake({
      documents: { [DOC_PATH]: LONG_TEXT },
      chatReplies: [
        readReply(DOC_PATH, 0, "call-read-0"),
        readReply(DOC_PATH, 1, "call-read-1"),
        readReply(DOC_PATH, 2, "call-read-2"),
        { chunks: ["I read it all."], toolCalls: [] },
      ],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const request = chatRequest({
      conversationId: CONVERSATION_ID,
      message: "Summarise my rulebook",
      documentIds: [DOC_PATH],
    });
    const authorization = request.headers.get("Authorization");
    const res = await handle(request);
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    expect(events.map((event) => event.content)).toEqual(["I read it all."]);

    // One model call per piece read, plus the answering call.
    const chats = upstreamChatCalls(calls);
    expect(chats).toHaveLength(4);
    const expectedPieces = [
      "a".repeat(12000),
      "b".repeat(12000),
      "c".repeat(100),
    ];
    for (const [index, expected] of expectedPieces.entries()) {
      // Tool results accumulate in the loop's messages: the latest
      // call carries every earlier piece's result beside its own.
      const results = toolResultsOf(chats[index + 1]);
      expect(results).toHaveLength(index + 1);
      const result = results[results.length - 1] as {
        documentId?: unknown;
        piece?: unknown;
        pieceCount?: unknown;
        text?: string;
      };
      expect(result.documentId).toBe(DOC_PATH);
      expect(result.piece).toBe(index);
      expect(result.pieceCount).toBe(3);
      expect(result.text).toBe(expected);
      expect((result.text ?? "").length).toBeLessThanOrEqual(12000);
    }
    // The document was read from storage with the caller's own JWT.
    const stored = storageCalls(calls);
    expect(stored.length).toBeGreaterThan(0);
    for (const call of stored) {
      expect(call.authorization).toBe(authorization);
      expect(call.apikey).toBe("anon-key");
    }

    const saves = messageSaves(calls);
    const replySave = saves[saves.length - 1];
    expect(replySave.body).toMatchObject({
      role: "assistant",
      content: "I read it all.",
    });
  });

  it("stops after 8 model calls with the continue note when a ninth would be needed", async () => {
    const { fetchImpl, calls } = makeFake({
      documents: { [DOC_PATH]: LONG_TEXT },
      chatReplies: Array.from({ length: 8 }, (_unused, index) =>
        readReply(DOC_PATH, index % 3, `call-read-${index}`),
      ),
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Summarise my rulebook",
        documentIds: [DOC_PATH],
      }),
    );
    expect(res.status).toBe(200);
    const events = await readSseEvents(res);
    const streamed = events
      .map((event) => String(event.content ?? ""))
      .join("");
    expect(streamed).toContain("stopped after 8 steps; ask me to continue");

    // Exactly eight model calls, never a ninth.
    expect(upstreamChatCalls(calls)).toHaveLength(8);

    const saves = messageSaves(calls);
    const replySave = saves[saves.length - 1];
    expect(String((replySave.body as { content?: unknown }).content)).toContain(
      "stopped after 8 steps; ask me to continue",
    );
  });

  it("fails a request for another user's document as not found, without fetching it", async () => {
    const { fetchImpl, calls } = makeFake({
      documents: { [OTHER_DOC_PATH]: "SECRET_OTHER_DOC text" },
      chatReplies: [
        readReply(OTHER_DOC_PATH, 0, "call-read-other"),
        { chunks: ["That document was not found."], toolCalls: [] },
      ],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Read the other document",
        // Even ticked by a crafted request, another user's document
        // stays out of reach (decision #328 bounds the tool).
        documentIds: [OTHER_DOC_PATH],
      }),
    );
    expect(res.status).toBe(200);
    await res.text();

    const chats = upstreamChatCalls(calls);
    expect(chats).toHaveLength(2);
    const results = toolResultsOf(chats[1]);
    expect(results).toHaveLength(1);
    expect(JSON.stringify(results)).toContain("not found");
    expect(JSON.stringify(results)).not.toContain("SECRET_OTHER_DOC");
    expect(
      storageCalls(calls).some((call) => call.url.includes(OTHER_ID)),
    ).toBe(false);
  });

  it("fails a request for an unticked document as not found, without fetching it", async () => {
    const { fetchImpl, calls } = makeFake({
      documents: { [UNTICKED_DOC_PATH]: "SECRET_UNTICKED_DOC text" },
      chatReplies: [
        readReply(UNTICKED_DOC_PATH, 0, "call-read-unticked"),
        { chunks: ["That document was not found."], toolCalls: [] },
      ],
    });
    const handle = createBuilderHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Read the unticked document",
        documentIds: [DOC_PATH],
      }),
    );
    expect(res.status).toBe(200);
    await res.text();

    const chats = upstreamChatCalls(calls);
    expect(chats).toHaveLength(2);
    const results = toolResultsOf(chats[1]);
    expect(results).toHaveLength(1);
    expect(JSON.stringify(results)).toContain("not found");
    expect(JSON.stringify(results)).not.toContain("SECRET_UNTICKED_DOC");
    expect(
      storageCalls(calls).some((call) => call.url.includes("unticked.md")),
    ).toBe(false);
  });
});

describe("builder chat document-loop failure (#591)", () => {
  it("sends a logged upstream error event when the second model call fails", async () => {
    const logged: string[] = [];
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    try {
      const docPath = `${CREATOR_ID}/${RULESET_ID}/long-rules.md`;
      const { fetchImpl, calls } = makeFake({
        documents: { [docPath]: "rulebook text" },
        chatReplies: [
          {
            chunks: [],
            toolCalls: [
              {
                id: "call-read-0",
                name: "read_document",
                arguments: JSON.stringify({ documentId: docPath, piece: 0 }),
              },
            ],
          },
          { chunks: ["I read it."], toolCalls: [] },
        ],
        chatStatuses: [200, 503],
      });
      const handle = createBuilderHandler(baseEnv(), fetchImpl);
      const res = await handle(
        chatRequest({
          conversationId: CONVERSATION_ID,
          message: "Summarise my rulebook",
          documentIds: [docPath],
        }),
      );
      expect(res.status).toBe(200);
      const events = await readSseEvents(res);
      const errorEvent = events.find((event) => event.type === "error");
      expect(errorEvent?.code).toBe("UPSTREAM_ERROR");
      const ref = errorEvent?.ref;
      expect(ref).toMatch(/^[0-9A-Z]{6}$/);
      // The same reference is logged server-side with the upstream code.
      expect(
        logged.some(
          (line) =>
            line.startsWith("[builder] ") &&
            line.includes(`ref=${String(ref)}`) &&
            line.includes("code=UPSTREAM_ERROR"),
        ),
      ).toBe(true);
      // The first step only asked to read, so no assistant reply is saved.
      const saves = messageSaves(calls);
      expect(saves).toHaveLength(1);
      expect(saves[0]?.body).toMatchObject({ role: "user" });
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("builder chat broken model stream (#599)", () => {
  it("sends a logged upstream error event when the first call's stream errors mid-read", async () => {
    const logged: string[] = [];
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    try {
      const { fetchImpl, calls } = makeFake({
        chatStreamErrors: [true],
      });
      const handle = createBuilderHandler(baseEnv(), fetchImpl);
      const res = await handle(
        chatRequest({
          conversationId: CONVERSATION_ID,
          message: "Summarise my rulebook",
        }),
      );
      expect(res.status).toBe(200);
      const events = await readSseEvents(res);
      const errorEvent = events.find((event) => event.type === "error");
      expect(errorEvent?.code).toBe("UPSTREAM_ERROR");
      const ref = errorEvent?.ref;
      expect(ref).toMatch(/^[0-9A-Z]{6}$/);
      // The same reference is logged server-side with the upstream code.
      expect(
        logged.some(
          (line) =>
            line.startsWith("[builder] ") &&
            line.includes(`ref=${String(ref)}`) &&
            line.includes("code=UPSTREAM_ERROR"),
        ),
      ).toBe(true);
      // Nothing had streamed, so no assistant reply is saved.
      const saves = messageSaves(calls);
      expect(saves).toHaveLength(1);
      expect(saves[0]?.body).toMatchObject({ role: "user" });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("sends a logged upstream error event when a follow-up call's stream errors mid-read", async () => {
    const logged: string[] = [];
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    try {
      const docPath = `${CREATOR_ID}/${RULESET_ID}/long-rules.md`;
      const { fetchImpl, calls } = makeFake({
        documents: { [docPath]: "rulebook text" },
        chatReplies: [
          {
            chunks: [],
            toolCalls: [
              {
                id: "call-read-0",
                name: "read_document",
                arguments: JSON.stringify({ documentId: docPath, piece: 0 }),
              },
            ],
          },
          { chunks: ["I read it."], toolCalls: [] },
        ],
        chatStreamErrors: [false, true],
      });
      const handle = createBuilderHandler(baseEnv(), fetchImpl);
      const res = await handle(
        chatRequest({
          conversationId: CONVERSATION_ID,
          message: "Summarise my rulebook",
          documentIds: [docPath],
        }),
      );
      expect(res.status).toBe(200);
      const events = await readSseEvents(res);
      const errorEvent = events.find((event) => event.type === "error");
      expect(errorEvent?.code).toBe("UPSTREAM_ERROR");
      const ref = errorEvent?.ref;
      expect(ref).toMatch(/^[0-9A-Z]{6}$/);
      // The same reference is logged server-side with the upstream code.
      expect(
        logged.some(
          (line) =>
            line.startsWith("[builder] ") &&
            line.includes(`ref=${String(ref)}`) &&
            line.includes("code=UPSTREAM_ERROR"),
        ),
      ).toBe(true);
      // The first step only asked to read, so no assistant reply is saved.
      const saves = messageSaves(calls);
      expect(saves).toHaveLength(1);
      expect(saves[0]?.body).toMatchObject({ role: "user" });
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("builder failures log under the builder's name (#592)", () => {
  function capturedLines(): { logged: string[]; restore: () => void } {
    const logged: string[] = [];
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    return { logged, restore: () => errorSpy.mockRestore() };
  }

  it("logs a builder error response under [builder], through the handler", async () => {
    const { logged, restore } = capturedLines();
    try {
      const { fetchImpl } = makeFake();
      const handle = createBuilderHandler(baseEnv(), fetchImpl);
      const res = await handle(
        chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }, null),
      );
      expect(res.status).toBe(401);
      const body = (await res.json()) as { code: string; ref: string };
      expect(
        logged.some(
          (line) =>
            line.startsWith("[builder] ") &&
            line.includes(`ref=${body.ref}`) &&
            line.includes("code=UNAUTHORIZED") &&
            line.includes("route=POST /builder/chat"),
        ),
      ).toBe(true);
    } finally {
      restore();
    }
  });

  it("logs a failed reply save under [builder], through the chat route", async () => {
    const { logged, restore } = capturedLines();
    try {
      const { fetchImpl } = makeFake({ failAssistantMessageSaves: true });
      const handle = createBuilderHandler(baseEnv(), fetchImpl);
      const res = await handle(
        chatRequest({
          conversationId: CONVERSATION_ID,
          message: "Summarise my rulebook",
        }),
      );
      expect(res.status).toBe(200);
      await readSseEvents(res);
      // The reply save finishes after the stream closes, so wait for
      // its log line rather than racing it.
      await vi.waitFor(() => {
        expect(
          logged.some(
            (line) =>
              line.startsWith("[builder] ") &&
              line.includes("code=REPLY_SAVE_FAILED") &&
              line.includes("route=POST /builder/chat") &&
              line.includes("detail=builder reply save failed"),
          ),
        ).toBe(true);
      });
    } finally {
      restore();
    }
  });

  it("logs a failed proposal save under [builder], through the chat route", async () => {
    const { logged, restore } = capturedLines();
    try {
      const addSneakChange = {
        kind: "move",
        operation: "add",
        targetId: "move:invented/combat/sneak",
        parentId: "move_category:invented/combat",
        object: {
          _id: "move:invented/combat/sneak",
          type: "move",
          name: "Sneak",
          text: "Avoid it.",
        },
      };
      const { fetchImpl } = makeFake({
        failAssistantMessageSaves: true,
        chatChunks: ["Adding a move."],
        chatToolCalls: [{ arguments: JSON.stringify(addSneakChange) }],
      });
      const handle = createBuilderHandler(baseEnv(), fetchImpl);
      const res = await handle(
        chatRequest({
          conversationId: CONVERSATION_ID,
          message: "Add a sneak move",
        }),
      );
      expect(res.status).toBe(200);
      const events = await readSseEvents(res);
      // The proposal still goes out, with no saved row to apply from.
      expect(events[1]).toMatchObject({ type: "proposal", messageId: null });
      expect(
        logged.some(
          (line) =>
            line.startsWith("[builder] ") &&
            line.includes("code=REPLY_SAVE_FAILED") &&
            line.includes("route=POST /builder/chat") &&
            line.includes("detail=builder proposal save failed"),
        ),
      ).toBe(true);
    } finally {
      restore();
    }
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
