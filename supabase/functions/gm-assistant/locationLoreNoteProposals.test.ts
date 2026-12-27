/**
 * Server tests for the GM assistant's location, lore and note
 * proposals (ticket #408, spec #251): a `propose_campaign_item` call
 * with kind "location", "lore" or "note" is checked — the shared shape
 * check (a name, plus optional long text) beside the campaign's linked
 * world, which a location and a lore entry need to be created in and a
 * campaign note does not — saved on the reply as pending (or invalid,
 * with the problem) and streamed back as a proposal event.
 *
 * Seam: the handler's HTTP boundary (Request in, Response out) with
 * both the PostgREST calls and the upstream model calls going through
 * one injected fetch, as proposals.test.ts does. What this catches: the
 * tool's extended kind list, the check's verdicts per kind, the
 * linked-world rule per kind, the reply and proposal saves and the
 * streamed events. What it misses (covered by the live and browser
 * tests): real row-level security on the proposals table and applying
 * a proposal.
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
async function readSsePayloads(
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

function restPosts(calls: RecordedCall[], table: string): RecordedCall[] {
  return calls.filter(
    (call) => call.url.includes(`/rest/v1/${table}`) && call.method === "POST",
  );
}

/** Runs one chat turn whose reply carries the given tool calls. */
async function runTurn(
  options: FakeOptions,
): Promise<{ calls: RecordedCall[]; payloads: Array<Record<string, unknown>> }> {
  const { fetchImpl, calls } = makeFake(options);
  const handle = createGmAssistantHandler(baseEnv(), fetchImpl);
  const res = await handle(
    chatRequest({ conversationId: CONVERSATION_ID, message: "Propose items" }),
  );
  expect(res.status).toBe(200);
  const payloads = await readSsePayloads(res);
  return { calls, payloads };
}

function toolCall(args: Record<string, unknown>, id = "call-1") {
  return {
    id,
    name: "propose_campaign_item",
    arguments: JSON.stringify(args),
  };
}

describe("gm assistant location, lore and note proposals (#408)", () => {
  it("offers the propose tool with the location, lore, note and edit kinds", async () => {
    const { calls } = await runTurn({
      chatReplies: [{ chunks: ["Hello"] }],
    });
    const upstream = calls.find((call) =>
      call.url.endsWith("/chat/completions"),
    );
    const body = upstream?.body as {
      tools: Array<{
        function: {
          name: string;
          parameters: {
            properties: { kind: { enum: string[] } };
          };
        };
      }>;
    };
    const propose = body.tools.find(
      (tool) => tool.function.name === "propose_campaign_item",
    );
    expect(propose?.function.parameters.properties.kind.enum).toEqual([
      "npc",
      "npc-edit",
      "location",
      "lore",
      "note",
      "location-edit",
      "lore-edit",
      "note-edit",
    ]);
  });

  it("saves a valid location proposal pending on the reply and streams a proposal event", async () => {
    const { calls, payloads } = await runTurn({
      chatReplies: [
        {
          chunks: ["Here is a location."],
          toolCalls: [
            toolCall({
              kind: "location",
              name: "The Sunken Kee",
              description: "A drowned keep in the mere.",
              gmDetails: "The keeper still walks the walls at night.",
            }),
          ],
        },
      ],
    });
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      expect(proposalSaves[0].body).toMatchObject({
        message_id: "reply-message-id",
        kind: "location",
        state: "pending",
        proposal: {
          kind: "location",
          name: "The Sunken Kee",
          description: "A drowned keep in the mere.",
          gmDetails: "The keeper still walks the walls at night.",
        },
      });
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({
      type: "proposal",
      proposalId: "proposal-id-1",
      messageId: "reply-message-id",
      kind: "location",
      state: "pending",
      proposal: {
        kind: "location",
        name: "The Sunken Kee",
        description: "A drowned keep in the mere.",
        gmDetails: "The keeper still walks the walls at night.",
      },
    });
    expect(event?.problem).toBeUndefined();
  });

  it("saves a valid lore proposal pending on the reply and streams a proposal event", async () => {
    const { calls, payloads } = await runTurn({
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "lore",
              name: "The Drowning of the Kee",
              text: "The keep sank in a single night, they say.",
            }),
          ],
        },
      ],
    });
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      expect(proposalSaves[0].body).toMatchObject({
        kind: "lore",
        state: "pending",
        proposal: {
          kind: "lore",
          name: "The Drowning of the Kee",
          text: "The keep sank in a single night, they say.",
        },
      });
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "lore", state: "pending" });
  });

  it("saves a valid note proposal pending even in a campaign with no linked world", async () => {
    const { calls, payloads } = await runTurn({
      worldId: null,
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "note",
              name: "Session secrets",
              body: "The harbourmaster knows more than he says.",
            }),
          ],
        },
      ],
    });
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      expect(proposalSaves[0].body).toMatchObject({
        kind: "note",
        state: "pending",
        proposal: {
          kind: "note",
          name: "Session secrets",
          body: "The harbourmaster knows more than he says.",
        },
      });
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "note", state: "pending" });
  });

  it("saves a location proposal without a name invalid, with the problem, and streams it", async () => {
    const { calls, payloads } = await runTurn({
      chatReplies: [
        {
          chunks: [],
          toolCalls: [toolCall({ kind: "location", description: "A keep." })],
        },
      ],
    });
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      const saved = proposalSaves[0].body as {
        state?: string;
        problem?: string;
      };
      expect(saved.state).toBe("invalid");
      expect(saved.problem).toMatch(/name/);
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
    expect(String(event?.problem)).toMatch(/name/);
  });

  it("saves a lore proposal whose text is not text invalid, with the problem", async () => {
    const { calls, payloads } = await runTurn({
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({ kind: "lore", name: "The Drowning", text: 42 }),
          ],
        },
      ],
    });
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      const saved = proposalSaves[0].body as {
        state?: string;
        problem?: string;
      };
      expect(saved.state).toBe("invalid");
      expect(saved.problem).toMatch(/text/);
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
  });

  it("saves a note proposal whose shared flag is not a boolean invalid, with the problem", async () => {
    const { calls, payloads } = await runTurn({
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({ kind: "note", name: "Secrets", shared: "yes" }),
          ],
        },
      ],
    });
    await vi.waitFor(() => {
      const proposalSaves = restPosts(calls, "assistant_proposals");
      expect(proposalSaves).toHaveLength(1);
      const saved = proposalSaves[0].body as {
        state?: string;
        problem?: string;
      };
      expect(saved.state).toBe("invalid");
      expect(saved.problem).toMatch(/shared/);
    });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
  });

  it("saves a location proposal in a campaign with no linked world invalid, with the problem", async () => {
    const { calls, payloads } = await runTurn({
      worldId: null,
      chatReplies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({ kind: "location", name: "The Sunken Kee" }),
          ],
        },
      ],
    });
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

  it("saves a lore proposal in a campaign with no linked world invalid, with the problem", async () => {
    const { calls, payloads } = await runTurn({
      worldId: null,
      chatReplies: [
        {
          chunks: [],
          toolCalls: [toolCall({ kind: "lore", name: "The Drowning" })],
        },
      ],
    });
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
  });
});
