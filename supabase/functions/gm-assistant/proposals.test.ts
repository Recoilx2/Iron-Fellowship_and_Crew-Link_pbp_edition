/**
 * Server tests for the GM assistant's proposal tool (ticket #407, spec
 * #251): a `propose_campaign_item` call the model makes on a chat turn
 * is checked — the shared shape check (a name and a voice) beside the
 * campaign's linked world — saved on the reply as pending (or invalid,
 * with the problem) and streamed back as a proposal event. A reply
 * that holds proposals but no text is still saved, with a short
 * generated line as its text, so its proposals have a reply to belong
 * to.
 *
 * Seam: the handler's HTTP boundary (Request in, Response out) with
 * both the PostgREST calls and the upstream model calls going through
 * one injected fetch, as handler.test.ts does. What this catches: the
 * tool being offered, the check's verdicts, the reply and proposal
 * saves and the streamed events. What it misses (covered by the live
 * tests): real row-level security on the proposals table.
 */
import { describe, expect, it, vi } from "vitest";

import {
  createGmAssistantHandler,
  type GmAssistantEnv,
  type UpstreamFetch,
} from "./handler";
import { mintRs256, testJwks } from "./testTokens";

const GM_ID = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN_ID = "22222222-2222-4222-8222-222222222222";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const WORLD_ID = "44444444-4444-4444-8444-444444444444";
const API_KEY = "sk-test-secret-KEY-abcdef123456";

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
  body: unknown;
}

interface FakeOptions {
  /** The campaign's linked world id; null means no world is linked. */
  worldId?: string | null;
  /** One scripted upstream reply per model call, in order. */
  chatReplies?: Array<{
    chunks?: string[];
    toolCalls?: Array<{ id?: string; name: string; arguments: string }>;
  }>;
}

function makeFake(options: FakeOptions = {}): {
  fetchImpl: UpstreamFetch;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  let chatCallCount = 0;
  let proposalSaveCount = 0;
  const fetchImpl: UpstreamFetch = async (input, init = {}) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    let body: unknown;
    try {
      body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    } catch {
      body = init.body;
    }
    calls.push({ url, method: (init.method ?? "GET").toUpperCase(), body });
    if (url.includes("/rest/v1/")) {
      if (url.includes("campaign_members")) {
        return Response.json([{ role: "gm" }]);
      }
      if (url.includes("assistant_conversations")) {
        return Response.json([
          { id: CONVERSATION_ID, campaign_id: CAMPAIGN_ID },
        ]);
      }
      if (url.includes("assistant_messages") && init.method === "POST") {
        return Response.json([{ id: "reply-message-id" }], { status: 201 });
      }
      if (url.includes("assistant_messages")) {
        return Response.json([]);
      }
      if (url.includes("assistant_settings")) {
        return Response.json([]);
      }
      if (url.includes("assistant_proposals") && init.method === "POST") {
        proposalSaveCount += 1;
        return Response.json(
          [{ id: `proposal-id-${proposalSaveCount}` }],
          { status: 201 },
        );
      }
      if (url.includes("/campaigns?")) {
        const select = new URL(url).searchParams.get("select") ?? "";
        if (select.includes("ruleset_id")) {
          return Response.json([{ ruleset_id: "classic" }]);
        }
        if (select.includes("world_id")) {
          return Response.json(
            options.worldId === null
              ? [{ world_id: null }]
              : [{ world_id: options.worldId ?? WORLD_ID }],
          );
        }
        return Response.json([]);
      }
      if (url.includes("/rulesets?")) {
        return Response.json([{ name: "Ironsworn" }]);
      }
      return Response.json([]);
    }
    if (url.endsWith("/models")) {
      return Response.json({
        data: [{ id: "test-chat-model", context_length: 4096 }],
      });
    }
    if (url.endsWith("/chat/completions")) {
      const scripted = options.chatReplies?.length
        ? options.chatReplies[
            Math.min(chatCallCount, options.chatReplies.length - 1)
          ]
        : undefined;
      chatCallCount += 1;
      const chunks = scripted?.chunks ?? [];
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`,
              ),
            );
          }
          for (const [index, toolCall] of (
            scripted?.toolCalls ?? []
          ).entries()) {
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
  return { fetchImpl, calls };
}

function chatRequest(body: unknown): Request {
  return new Request("http://x/gm-assistant/chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${gmToken()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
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

function restPosts(calls: RecordedCall[], table: string): RecordedCall[] {
  return calls.filter(
    (call) => call.url.includes(`/rest/v1/${table}`) && call.method === "POST",
  );
}

describe("gm assistant proposal tool (#407)", () => {
  it("offers the propose and draft tools beside the read tools on a chat turn", async () => {
    const { fetchImpl, calls } = makeFake({
      chatReplies: [{ chunks: ["Hello"] }],
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "hi" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    const body = upstream?.body as {
      tools: Array<{ type: string; function: { name: string } }>;
    };
    expect(body.tools.map((tool) => tool.function.name)).toEqual([
      "search_campaign",
      "get_campaign_item",
      "list_plot_steps",
      "get_random_table",
      "roll_random_table",
      "search_ruleset",
      "get_ruleset_move",
      "get_ruleset_oracle",
      "roll_ruleset_oracle",
      "get_recent_posts",
      "propose_campaign_item",
      "draft_channel_post",
    ]);
  });

  it("saves a valid NPC proposal pending on the reply and streams a proposal event", async () => {
    const { fetchImpl, calls } = makeFake({
      chatReplies: [
        {
          chunks: ["Here is an NPC."],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: JSON.stringify({
                kind: "npc",
                name: "Mara Fenwick",
                voice: "Low and unhurried.",
              }),
            },
          ],
        },
      ],
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Make an NPC" }),
    );
    expect(res.status).toBe(200);
    const payloads = await readSsePayloads(res);

    // The reply is saved once, with its streamed text.
    const messageSaves = restPosts(calls, "assistant_messages");
    const replySave = messageSaves.find(
      (call) => (call.body as { role?: string }).role === "assistant",
    );
    expect(replySave?.body).toMatchObject({
      conversation_id: CONVERSATION_ID,
      role: "assistant",
      content: "Here is an NPC.",
      // Saved by the proposal path (#407), the reply carries the mark
      // of the model that wrote it as taking tools (#977), so a later
      // model switch cannot relabel it with the no-tools notice. Under
      // the default env every model takes tools, so this is true.
      model_takes_tools: true,
    });

    // The proposal is saved on that reply, pending, with its payload.
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      expect(proposalSaves[0].body).toMatchObject({
        message_id: "reply-message-id",
        kind: "npc",
        state: "pending",
        proposal: {
          kind: "npc",
          name: "Mara Fenwick",
          voice: "Low and unhurried.",
        },
      });
    });

    // The proposal event is streamed after the text.
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({
      type: "proposal",
      proposalId: "proposal-id-1",
      messageId: "reply-message-id",
      kind: "npc",
      state: "pending",
      proposal: {
        kind: "npc",
        name: "Mara Fenwick",
        voice: "Low and unhurried.",
      },
    });
    expect(event?.problem).toBeUndefined();
  });

  it("saves a reply that holds a proposal but no text with a generated line", async () => {
    const { fetchImpl, calls } = makeFake({
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: JSON.stringify({
                kind: "npc",
                name: "Mara Fenwick",
                voice: "Low and unhurried.",
              }),
            },
          ],
        },
      ],
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Make an NPC" }),
    );
    expect(res.status).toBe(200);
    await res.text();
    await vi.waitFor(() => {
      const replySave = restPosts(calls, "assistant_messages").find(
        (call) => (call.body as { role?: string }).role === "assistant",
      );
      expect(replySave?.body).toMatchObject({
        role: "assistant",
        content: "Proposed 1 change",
      });
    });
    await vi.waitFor(() => {
      expect(restPosts(calls, "assistant_proposals")).toHaveLength(1);
    });
  });

  it("saves a proposal without a voice invalid, with the problem, and streams it", async () => {
    const { fetchImpl, calls } = makeFake({
      chatReplies: [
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
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Make an NPC" }),
    );
    expect(res.status).toBe(200);
    const payloads = await readSsePayloads(res);
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      const saved = proposalSaves[0].body as {
        state?: string;
        problem?: string;
      };
      expect(saved.state).toBe("invalid");
      expect(saved.problem).toMatch(/voice/);
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
    expect(String(event?.problem)).toMatch(/voice/);
  });

  it("saves a proposal in a campaign with no linked world invalid, with the problem", async () => {
    const { fetchImpl, calls } = makeFake({
      worldId: null,
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: JSON.stringify({
                kind: "npc",
                name: "Mara Fenwick",
                voice: "Low and unhurried.",
              }),
            },
          ],
        },
      ],
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Make an NPC" }),
    );
    expect(res.status).toBe(200);
    const payloads = await readSsePayloads(res);
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      const saved = proposalSaves[0].body as {
        state?: string;
        problem?: string;
      };
      expect(saved.state).toBe("invalid");
      expect(saved.problem).toMatch(/world/);
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
    expect(String(event?.problem)).toMatch(/world/);
  });

  it("saves one reply holding several proposals, each as its own row", async () => {
    const { fetchImpl, calls } = makeFake({
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-1",
              name: "propose_campaign_item",
              arguments: JSON.stringify({
                kind: "npc",
                name: "Mara Fenwick",
                voice: "Low and unhurried.",
              }),
            },
            {
              id: "call-2",
              name: "propose_campaign_item",
              arguments: JSON.stringify({
                kind: "npc",
                name: "Tomás Reed",
                voice: "Bright and quick.",
              }),
            },
          ],
        },
      ],
    });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Make two NPCs" }),
    );
    expect(res.status).toBe(200);
    const payloads = await readSsePayloads(res);
    await vi.waitFor(() => {
      expect(restPosts(calls, "assistant_proposals")).toHaveLength(2);
    });
    // One reply row for both proposals, with the generated line.
    const replySaves = restPosts(calls, "assistant_messages").filter(
      (call) => (call.body as { role?: string }).role === "assistant",
    );
    expect(replySaves).toHaveLength(1);
    expect(replySaves[0].body).toMatchObject({ content: "Proposed 2 changes" });
    const events = payloads.filter((payload) => payload.type === "proposal");
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.proposalId)).toEqual([
      "proposal-id-1",
      "proposal-id-2",
    ]);
  });

  // A stream carrying proposal and draft calls anyway (#1234): on a
  // turn where no tools were offered, both calls are ignored — no
  // proposal saved, no card streamed — and the reply text still saves.
  const unofferedReply = {
    chunks: ["Here is the reply."],
    toolCalls: [
      {
        id: "call-1",
        name: "propose_campaign_item",
        arguments: JSON.stringify({
          kind: "npc",
          name: "Mara Fenwick",
          voice: "Low and unhurried.",
        }),
      },
      {
        id: "call-2",
        name: "draft_channel_post",
        arguments: JSON.stringify({
          channel: "In character",
          text: "Mara steps into the firelight.",
        }),
      },
    ],
  };

  it("ignores proposal and draft calls streamed in outline-revision mode, where no tools are offered (#1234)", async () => {
    const { fetchImpl, calls } = makeFake({ chatReplies: [unofferedReply] });
    const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
    const res = await handle(
      chatRequest({
        conversationId: CONVERSATION_ID,
        message: "Revise the outline",
        mode: "outline-revision",
      }),
    );
    expect(res.status).toBe(200);
    const payloads = await readSsePayloads(res);

    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    expect(upstream?.body).not.toHaveProperty("tools");
    expect(restPosts(calls, "assistant_proposals")).toHaveLength(0);
    expect(payloads.filter((payload) => payload.type === "proposal")).toHaveLength(0);
    const replySave = restPosts(calls, "assistant_messages").find(
      (call) => (call.body as { role?: string }).role === "assistant",
    );
    expect(replySave?.body).toMatchObject({
      role: "assistant",
      content: "Here is the reply.",
    });
  });

  it("ignores proposal and draft calls from a model outside the tool list (#1234)", async () => {
    const { fetchImpl, calls } = makeFake({ chatReplies: [unofferedReply] });
    // The server marks only some other model as taking tools, so the
    // stand-in chat model is offered none.
    const handle = createGmAssistantHandler(
      baseEnv({ toolModels: "some-other-tool-model" }),
      fetchImpl,
    );
    const res = await handle(
      chatRequest({ conversationId: CONVERSATION_ID, message: "Make an NPC" }),
    );
    expect(res.status).toBe(200);
    const payloads = await readSsePayloads(res);

    const upstream = calls.find((call) => call.url.endsWith("/chat/completions"));
    expect(upstream?.body).not.toHaveProperty("tools");
    expect(restPosts(calls, "assistant_proposals")).toHaveLength(0);
    expect(payloads.filter((payload) => payload.type === "proposal")).toHaveLength(0);
    const replySave = restPosts(calls, "assistant_messages").find(
      (call) => (call.body as { role?: string }).role === "assistant",
    );
    expect(replySave?.body).toMatchObject({
      role: "assistant",
      content: "Here is the reply.",
    });
  });
});
