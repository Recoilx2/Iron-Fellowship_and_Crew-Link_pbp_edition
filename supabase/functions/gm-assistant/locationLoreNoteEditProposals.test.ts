/**
 * Server tests for the GM assistant's location, lore and note edit
 * proposals (ticket #419, spec #251): a `propose_campaign_item` call
 * with kind "location-edit", "lore-edit" or "note-edit" names an
 * existing item and the changed fields. The server checks the shape
 * (the shared check), then reads the item filtered by this campaign —
 * a location or lore entry by this campaign's linked world, a note by
 * this campaign — with the caller's JWT, so an item outside this
 * campaign, including one in another campaign the same GM runs, reads
 * as not found and the proposal is saved invalid with the problem. A
 * found item's proposal is saved pending, enriched with the item's id
 * and the changed fields' current values, so the card can preview old
 * beside new and Apply can update the right item.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch. The fake database answers PostgREST filters over its
 * rows, so a read that forgot the world or campaign filter would return
 * the other campaign's item and fail here. What this misses (covered by
 * the live and browser tests): real row-level security, the real
 * upstream and applying the edit.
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
const CAMPAIGN_NO_WORLD = "22222222-2222-4222-8222-cccccccccccc";
const WORLD_A = "44444444-4444-4444-8444-aaaaaaaaaaaa";
const WORLD_B = "44444444-4444-4444-8444-bbbbbbbbbbbb";
const CONVERSATION_A = "33333333-3333-4333-8333-aaaaaaaaaaaa";
const CONVERSATION_NO_WORLD = "33333333-3333-4333-8333-cccccccccccc";
const LOCATION_A = "55555555-5555-4555-8555-aaaaaaaaaaaa";
const LOCATION_B = "55555555-5555-4555-8555-bbbbbbbbbbbb";
const LORE_A = "66666666-6666-4666-8666-aaaaaaaaaaaa";
const LORE_B = "66666666-6666-4666-8666-bbbbbbbbbbbb";
const NOTE_A = "77777777-7777-4777-8777-aaaaaaaaaaaa";
const NOTE_B = "77777777-7777-4777-8777-bbbbbbbbbbbb";
const API_KEY = "sk-test-secret-KEY-abcdef123456";

const LOCATION_NAME = "The Sunken Kee";
const OTHER_LOCATION_NAME = "The Drowned Keep";
const OLD_DESCRIPTION = "A drowned keep in the mere.";
const OLD_GM_DETAILS = "The keeper still walks the walls at night.";
const LORE_NAME = "The Drowning";
const OLD_LORE_TEXT = "The keep sank in a single night, they say.";
const NOTE_TITLE = "Session secrets";
const OTHER_NOTE_TITLE = "Other campaign secrets";
const OLD_NOTE_BODY = "The harbourmaster knows more than he says.";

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
      { id: CAMPAIGN_NO_WORLD, world_id: null, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_B, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_NO_WORLD, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_locations: [
      { id: LOCATION_A, world_id: WORLD_A, name: LOCATION_NAME },
      // The same GM's other campaign's location: readable by this GM
      // without the world filter, invisible to a read scoped to world A.
      { id: LOCATION_B, world_id: WORLD_B, name: OTHER_LOCATION_NAME },
    ],
    world_lore: [
      { id: LORE_A, world_id: WORLD_A, name: LORE_NAME },
      // The same name in the other campaign's world: only the world
      // filter tells them apart.
      { id: LORE_B, world_id: WORLD_B, name: LORE_NAME },
    ],
    world_notes: [
      { id: "loc-pub", world_id: WORLD_A, location_id: LOCATION_A, gm_only: false },
      { id: "loc-gm", world_id: WORLD_A, location_id: LOCATION_A, gm_only: true },
      { id: "lore-pub", world_id: WORLD_A, lore_id: LORE_A, gm_only: false },
    ],
    world_note_contents: [
      { note_id: "loc-pub", content: yjsB64(OLD_DESCRIPTION) },
      { note_id: "loc-gm", content: yjsB64(OLD_GM_DETAILS) },
      { note_id: "lore-pub", content: yjsB64(OLD_LORE_TEXT) },
    ],
    campaign_notes: [
      {
        id: NOTE_A,
        campaign_id: CAMPAIGN_A,
        title: NOTE_TITLE,
        shared: false,
        kind: "note",
      },
      // The same GM's other campaign's note: readable by this GM
      // without the campaign filter, invisible to a read scoped to
      // campaign A.
      {
        id: NOTE_B,
        campaign_id: CAMPAIGN_B,
        title: OTHER_NOTE_TITLE,
        shared: true,
        kind: "note",
      },
    ],
    campaign_note_contents: [
      { note_id: NOTE_A, content: yjsB64(OLD_NOTE_BODY) },
      { note_id: NOTE_B, content: yjsB64("Another campaign's body.") },
    ],
    assistant_conversations: [
      { id: CONVERSATION_A, campaign_id: CAMPAIGN_A },
      { id: CONVERSATION_NO_WORLD, campaign_id: CAMPAIGN_NO_WORLD },
    ],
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

async function runChat(
  fake: ReturnType<typeof makeFake>,
  conversationId: string,
): Promise<Array<Record<string, unknown>>> {
  const handle = createGmAssistantHandler(baseEnv(), fake.fetchImpl);
  const res = await handle(chatRequest(conversationId, "Edit the keep"));
  expect(res.status).toBe(200);
  return readSsePayloads(res);
}

function toolCall(args: Record<string, unknown>): ScriptedCall {
  return {
    id: "call-1",
    name: "propose_campaign_item",
    arguments: JSON.stringify(args),
  };
}

describe("gm assistant location, lore and note edit proposals (#419)", () => {
  it("saves a valid location edit pending, enriched with the location's id and current values", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: ["Here is the edit."],
          toolCalls: [
            toolCall({
              kind: "location-edit",
              name: LOCATION_NAME,
              changes: {
                description: "A keep drowned in the mere.",
                gmDetails: "The keeper walks the walls at dawn now.",
              },
            }),
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The location read is scoped to this campaign's world and the exact name.
    const locationRead = fake.calls.find((call) => call.url.includes("/rest/v1/world_locations"));
    expect(locationRead?.url).toContain(`world_id=eq.${WORLD_A}`);
    expect(locationRead?.url).toContain(`name=eq.${encodeURIComponent(LOCATION_NAME)}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      message_id: "reply-message-id",
      kind: "location-edit",
      state: "pending",
      problem: null,
    });
    const saved = saves[0].proposal as Record<string, unknown>;
    expect(saved).toMatchObject({
      kind: "location-edit",
      name: LOCATION_NAME,
      locationId: LOCATION_A,
      changes: {
        description: "A keep drowned in the mere.",
        gmDetails: "The keeper walks the walls at dawn now.",
      },
    });
    // The current values are the changed fields' old values: the row's
    // name and the notes' saved text.
    const current = saved.current as Record<string, unknown>;
    expect(String(current.description)).toContain(OLD_DESCRIPTION);
    expect(String(current.gmDetails)).toContain(OLD_GM_DETAILS);
    expect(Object.keys(current).sort()).toEqual(["description", "gmDetails"]);

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({
      type: "proposal",
      proposalId: "proposal-id-1",
      messageId: "reply-message-id",
      kind: "location-edit",
      state: "pending",
    });
    expect(event?.problem).toBeUndefined();
  });

  it("saves a valid lore edit pending, enriched with the entry's id and current text", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "lore-edit",
              name: LORE_NAME,
              changes: { text: "The keep sank in a single night, they say — and rose again." },
            }),
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The lore read is scoped to this campaign's world: the same name
    // exists in the other campaign's world and must not be found.
    const loreRead = fake.calls.find((call) => call.url.includes("/rest/v1/world_lore"));
    expect(loreRead?.url).toContain(`world_id=eq.${WORLD_A}`);
    expect(loreRead?.url).toContain(`name=eq.${encodeURIComponent(LORE_NAME)}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "lore-edit", state: "pending", problem: null });
    const saved = saves[0].proposal as Record<string, unknown>;
    expect(saved).toMatchObject({ kind: "lore-edit", name: LORE_NAME, loreId: LORE_A });
    const current = saved.current as Record<string, unknown>;
    expect(String(current.text)).toContain(OLD_LORE_TEXT);

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "lore-edit", state: "pending" });
  });

  it("saves a valid note edit pending, enriched with the note's id and current values", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "note-edit",
              name: NOTE_TITLE,
              changes: {
                body: "The harbourmaster knows far more than he says.",
                shared: true,
              },
            }),
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The note read is scoped to this campaign and the exact title.
    const noteRead = fake.calls.find((call) => call.url.includes("/rest/v1/campaign_notes"));
    expect(noteRead?.url).toContain(`campaign_id=eq.${CAMPAIGN_A}`);
    expect(noteRead?.url).toContain(`title=eq.${encodeURIComponent(NOTE_TITLE)}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "note-edit", state: "pending", problem: null });
    const saved = saves[0].proposal as Record<string, unknown>;
    expect(saved).toMatchObject({
      kind: "note-edit",
      name: NOTE_TITLE,
      noteId: NOTE_A,
      changes: {
        body: "The harbourmaster knows far more than he says.",
        shared: true,
      },
    });
    const current = saved.current as Record<string, unknown>;
    expect(String(current.body)).toContain(OLD_NOTE_BODY);
    expect(current.shared).toBe(false);

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "note-edit", state: "pending" });
  });

  it("saves an edit naming another campaign's note (same GM) invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "note-edit",
              name: OTHER_NOTE_TITLE,
              changes: { body: "A body that must not land." },
            }),
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    // The read still carries this campaign's filter: without it the
    // other campaign's note would have been found.
    const noteRead = fake.calls.find((call) => call.url.includes("/rest/v1/campaign_notes"));
    expect(noteRead?.url).toContain(`campaign_id=eq.${CAMPAIGN_A}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    const problem = String(saves[0].problem ?? "");
    expect(problem).toContain(OTHER_NOTE_TITLE);
    expect(problem.toLowerCase()).toContain("campaign");

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "note-edit", state: "invalid" });
    expect(String(event?.problem)).toContain(OTHER_NOTE_TITLE);
  });

  it("saves an edit naming another campaign's location (same GM) invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "location-edit",
              name: OTHER_LOCATION_NAME,
              changes: { description: "A description that must not land." },
            }),
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_A);

    const locationRead = fake.calls.find((call) => call.url.includes("/rest/v1/world_locations"));
    expect(locationRead?.url).toContain(`world_id=eq.${WORLD_A}`);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    const problem = String(saves[0].problem ?? "");
    expect(problem).toContain(OTHER_LOCATION_NAME);
    expect(problem.toLowerCase()).toContain("world");

    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "location-edit", state: "invalid" });
  });

  it("saves a location edit in a campaign with no linked world invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "location-edit",
              name: LOCATION_NAME,
              changes: { description: "A keep." },
            }),
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_NO_WORLD);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "").toLowerCase()).toContain("world");
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", state: "invalid" });
  });

  it("saves a note edit in a campaign with no linked world pending (a note needs no world)", async () => {
    const tables = defaultTables();
    tables.campaign_notes = [
      {
        id: NOTE_A,
        campaign_id: CAMPAIGN_NO_WORLD,
        title: NOTE_TITLE,
        shared: false,
        kind: "note",
      },
    ];
    tables.campaign_note_contents = [{ note_id: NOTE_A, content: yjsB64(OLD_NOTE_BODY) }];
    const fake = makeFake({
      tables,
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "note-edit",
              name: NOTE_TITLE,
              changes: { body: "A new body." },
            }),
          ],
        },
      ],
    });
    const payloads = await runChat(fake, CONVERSATION_NO_WORLD);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ kind: "note-edit", state: "pending", problem: null });
    const event = payloads.find((payload) => payload.type === "proposal");
    expect(event).toMatchObject({ type: "proposal", kind: "note-edit", state: "pending" });
  });

  it("saves an edit whose changes name no known field invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "location-edit",
              name: LOCATION_NAME,
              changes: { hatSize: 42 },
            }),
          ],
        },
      ],
    });
    await runChat(fake, CONVERSATION_A);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "")).toMatch(/field/);
  });

  it("saves a note edit whose shared change is not a boolean invalid, with the problem", async () => {
    const fake = makeFake({
      replies: [
        {
          chunks: [],
          toolCalls: [
            toolCall({
              kind: "note-edit",
              name: NOTE_TITLE,
              changes: { shared: "yes" },
            }),
          ],
        },
      ],
    });
    await runChat(fake, CONVERSATION_A);

    const saves = proposalSaves(fake.calls);
    expect(saves).toHaveLength(1);
    expect(saves[0].state).toBe("invalid");
    expect(String(saves[0].problem ?? "")).toMatch(/shared/);
  });
});
