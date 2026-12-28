/**
 * Server tests for the GM assistant's no-tools fallback (ticket #410,
 * spec #251): a model the server config does not mark as taking tools
 * is offered no tools and still receives the GM's pinned context, and
 * the models route carries the tools mark beside the image-capable one
 * (#382, #411) so the client can show its notice.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch, via the shared harness in testHarness.ts (this file
 * keeps its own tables and model ids). What this catches: the tools
 * mark in the server config, the fallback request shape, and the pinned
 * context sent beside it. What it misses (covered by the live tests):
 * real row-level security and the real upstream.
 */
import { describe, expect, it } from "vitest";

import {
  CAMPAIGN_A,
  CONVERSATION_ID,
  GM_ID,
  WORLD_A,
  baseEnv,
  chatRequest,
  makeFake as makeHarnessFake,
  replyText,
  type Recorded,
  type Row,
  type ScriptedReply,
} from "./testHarness";
import {
  createGmAssistantHandler,
  type GmAssistantEnv,
} from "./handler";
import { mintRs256 } from "./testTokens";

const TOOL_MODEL = "stand-in-tool-model";
const PLAIN_MODEL = "stand-in-plain-model";
const NPC_A = "55555555-5555-4555-8555-aaaaaaaaaaaa";

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [{ id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" }],
    campaign_members: [{ campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" }],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_npcs: [
      {
        id: NPC_A,
        world_id: WORLD_A,
        name: "Mira Vale",
        pronouns: "she/her",
        species: "human",
        // A voiced NPC: the voice line keeps the pinned section non-empty
        // (a bare name is only the section's label, which is dropped).
        voice: "Speaks softly.",
        rank: null,
        callsign: null,
      },
    ],
    world_npc_gm_details: [],
    world_locations: [],
    world_lore: [],
    world_notes: [],
    world_note_contents: [],
    campaign_notes: [],
    campaign_note_contents: [],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
    assistant_settings: [],
    assistant_messages: [],
  };
}

/** The GM's saved settings: the chosen model and one pinned NPC. */
function settingsRow(model: string): Row {
  return {
    campaign_id: CAMPAIGN_A,
    gm_id: GM_ID,
    model,
    context: {
      includeOutline: false,
      lore: [],
      npcs: [{ id: NPC_A, includeGmParts: false }],
      locations: [],
      notes: [],
      channels: [],
    },
  };
}

function makeFake(options: {
  tables?: Record<string, Row[]>;
  replies: ScriptedReply[];
}) {
  return makeHarnessFake({
    tables: options.tables ?? defaultTables(),
    replies: options.replies,
    models: [
      { id: TOOL_MODEL, context_length: 4096 },
      { id: PLAIN_MODEL, context_length: 4096 },
    ],
  });
}

/** The server config marking only TOOL_MODEL as taking tools (#410). */
function envMarkingTools(): GmAssistantEnv {
  return { ...baseEnv(), toolModels: TOOL_MODEL };
}

function gmToken(): string {
  return mintRs256({
    role: "authenticated",
    sub: GM_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
}

async function runChat(
  env: GmAssistantEnv,
  fake: ReturnType<typeof makeFake>,
  message: string,
): Promise<string> {
  const handle = createGmAssistantHandler(env, fake.fetchImpl);
  const res = await handle(chatRequest(message));
  expect(res.status).toBe(200);
  return replyText(await res.text());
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

describe("gm assistant no-tools fallback (#410)", () => {
  it("offers a model marked for tools the read, propose and draft tools", async () => {
    const tables = defaultTables();
    tables.assistant_settings = [settingsRow(TOOL_MODEL)];
    const fake = makeFake({ tables, replies: [{ chunks: ["Hello"] }] });
    await runChat(envMarkingTools(), fake, "Who is Mira?");

    const [request] = fake.modelCalls();
    const names = (request.tools ?? []).map((tool) => tool.function.name);
    expect(names).toContain("search_campaign");
    expect(names).toContain("propose_campaign_item");
    expect(names).toContain("draft_channel_post");
  });

  it("offers a model not marked for tools no tools, and still sends the pinned context", async () => {
    const tables = defaultTables();
    tables.assistant_settings = [settingsRow(PLAIN_MODEL)];
    const fake = makeFake({ tables, replies: [{ chunks: ["Hello"] }] });
    const text = await runChat(envMarkingTools(), fake, "Who is Mira?");
    expect(text).toBe("Hello");

    const [request] = fake.modelCalls();
    // No tools on the wire at all: the request is exactly the v1 shape.
    expect(request.tools).toBeUndefined();
    expect(
      (request as unknown as Record<string, unknown>).parallel_tool_calls,
    ).toBeUndefined();
    // The GM's pinned context is still sent, as v1 sent it.
    const pinned = request.messages.find((message) =>
      message.content.startsWith("Campaign context chosen by the GM"),
    );
    expect(pinned?.content).toContain("NPC: Mira Vale");
    // The reply still streams and saves like any other, carrying the
    // mark of the model that wrote it (#977) so a later model switch
    // cannot relabel it.
    expect(savedAssistantReplies(fake.calls)).toEqual([
      expect.objectContaining({
        conversation_id: CONVERSATION_ID,
        role: "assistant",
        content: "Hello",
        stopped_partway: false,
        model_takes_tools: false,
      }),
    ]);
  });

  it("saves a tool model's reply as taking tools, so its notice stays off (#977)", async () => {
    const tables = defaultTables();
    tables.assistant_settings = [settingsRow(TOOL_MODEL)];
    const fake = makeFake({ tables, replies: [{ chunks: ["Hello"] }] });
    await runChat(envMarkingTools(), fake, "Who is Mira?");

    expect(savedAssistantReplies(fake.calls)).toEqual([
      expect.objectContaining({
        conversation_id: CONVERSATION_ID,
        role: "assistant",
        content: "Hello",
        model_takes_tools: true,
      }),
    ]);
  });

  it("marks the models route with supports_tools beside supports_images", async () => {
    const fake = makeFake({ replies: [] });
    const handle = createGmAssistantHandler(envMarkingTools(), fake.fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_A}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      endpointHost: "llm.test",
      models: [
        {
          id: TOOL_MODEL,
          context_tokens: 4096,
          supports_images: false,
          supports_tools: true,
        },
        {
          id: PLAIN_MODEL,
          context_tokens: 4096,
          supports_images: false,
          supports_tools: false,
        },
      ],
    });
  });

  it("marks every model as taking tools when the config lists none", async () => {
    // Blank tool config keeps the pre-#410 behaviour: tools offered to
    // every allowed model, so an unconfigured server loses nothing.
    const fake = makeFake({ replies: [] });
    const handle = createGmAssistantHandler(baseEnv(), fake.fetchImpl);
    const res = await handle(
      new Request(`http://x/gm-assistant/models?campaignId=${CAMPAIGN_A}`, {
        headers: { Authorization: `Bearer ${gmToken()}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      models: Array<{ id: string; supports_tools: boolean }>;
    };
    expect(
      body.models.map((model) => [model.id, model.supports_tools]),
    ).toEqual([
      [TOOL_MODEL, true],
      [PLAIN_MODEL, true],
    ]);
  });
});
