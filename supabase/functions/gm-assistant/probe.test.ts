/**
 * Tests for the GM assistant's real-model probe (ticket #415, spec
 * #251).
 *
 * Seams, all of them the probe's own entry points:
 * - `runGmAssistantProbe` drives the assistant handler in-process with
 *   the stand-in model and the invented fixture campaign: the stand-in
 *   run, which is part of `npm test`.
 * - `runGmAssistantProbe` with `PAID_RUN=1` and `parseChatSse` drive the
 *   assistant over the local stack's HTTP gateway against a fake stack,
 *   so the paid run's shape — the seeded campaign, the gateway URLs, the
 *   model the server would use, the parse of its answer — is proven here
 *   with no money spent and no stack running.
 * - `runGmAssistantProbePreflight` is the check that must pass on the
 *   environment file a paid run will use, before one is asked for.
 * What these miss, and only the owner-approved paid run can show: a real
 * model's answers, and the real stack's Deno wiring and row-level
 * security.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assertProbePassed,
  parseChatSse,
  runGmAssistantProbe,
  runGmAssistantProbePreflight,
} from "./probe";
import { checkAssistantProposal } from "../shared/assistantProposals";
import {
  FERRY_NPC_NAME,
  FERRY_NPC_VOICE,
  NUDGE_WORD,
  PROBE_CAMPAIGN_ID,
  PROBE_CHANNEL_ID,
  PROBE_CONVERSATION_ID,
  TAVERN_CHANNEL_NAME,
} from "./probe-fixtures/campaignWorld";
import { RECORDED_ANSWER } from "./probe-fixtures/recordedAnswer";

/** The NPC the stand-in model proposes; invented, and not in the fixture. */
const PROPOSED_NPC_NAME = "Wick Marrow";
const PROPOSED_NPC_VOICE =
  "Rattles off bearings like a tide-table: 'Two marks south of the bell, " +
  "and mind the third step. It is not there.'";

/** The model the fake stack's assistant reports as allowed. */
const STACK_MODEL = "probe-cheap-model";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("gm assistant probe stand-in run (#415)", () => {
  it("passes against the stand-in model: a world lookup, a nudge from the posts, and a saved NPC proposal", async () => {
    vi.stubEnv("PAID_RUN", "");
    vi.stubEnv("GM_PROBE_MODEL", "");

    const result = await runGmAssistantProbe();

    // The stand-in model answered, in process: nothing left the machine.
    expect(result.mode).toBe("stand-in");
    expect(result.model).toBe("stand-in-model");

    // The lookup question was answered by reading the world: the reply
    // names the ferry-keeper, who is only in the campaign's world (the
    // probe pins no context at all).
    expect(result.turns).toHaveLength(3);
    expect(result.turns[0].question).toContain("ferry");
    expect(result.turns[0].replyText).toContain(FERRY_NPC_NAME);

    // ... and it read them: every tool call it made, and the results the
    // model received back, in order.
    expect(result.observedToolCalls).toEqual([
      "search_campaign",
      "get_campaign_item",
      "get_recent_posts",
      "get_recent_posts",
    ]);
    expect(result.turns[0].toolResults.join("\n")).toContain(FERRY_NPC_NAME);
    expect(result.turns[0].toolResults.join("\n")).toContain(FERRY_NPC_VOICE);

    // The nudge question was answered from the players' own posts: the
    // invented word only those two posts hold comes back in the reply.
    expect(result.turns[1].question).toContain("nudge");
    expect(result.turns[1].replyText.toLowerCase()).toContain(NUDGE_WORD);
    expect(result.turns[1].toolResults.join("\n")).toContain(NUDGE_WORD);
    expect(result.turns[1].toolResults.join("\n")).toContain(TAVERN_CHANNEL_NAME);

    // A valid proposal was saved, checked by the same shared check the
    // server uses before it saves one.
    expect(result.proposal).toMatchObject({ kind: "npc", state: "pending" });
    const proposed = result.proposal?.proposal ?? {};
    expect(proposed).toMatchObject({
      kind: "npc",
      name: PROPOSED_NPC_NAME,
      voice: PROPOSED_NPC_VOICE,
    });
    expect(checkAssistantProposal(proposed)).toEqual({ ok: true, proposal: proposed });

    // No chat post was written: the assistant only ever proposes, and the
    // channel holds the same two posts it held before the run.
    expect(result.chatPosts).toEqual({ before: 2, after: 2 });

    // The stand-in's reported token use was captured across model calls.
    expect(result.usageTotals.total_tokens).toBeGreaterThan(0);

    // One gate for both modes: it names nothing to fix on a good run.
    expect(() => assertProbePassed(result)).not.toThrow();
  });

  it("refuses a real model named without the paid switch, and calls nothing", async () => {
    vi.stubEnv("PAID_RUN", "");
    const realFetch = vi.fn(async () => {
      throw new Error("the real endpoint must not be called");
    });

    // Named on the call, or in the environment a paid run's script sets.
    await expect(
      runGmAssistantProbe({ model: "~deepseek/deepseek-flash-latest", realFetch }),
    ).rejects.toThrow(/paid run/);

    vi.stubEnv("GM_PROBE_MODEL", "~deepseek/deepseek-flash-latest");
    await expect(runGmAssistantProbe({ realFetch })).rejects.toThrow(/paid run/);

    expect(realFetch).not.toHaveBeenCalled();
  });

  it("the gate refuses a stand-in run that called no tool, and a proposal saved on the wrong turn", async () => {
    vi.stubEnv("PAID_RUN", "");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const result = await runGmAssistantProbe();

    expect(() =>
      assertProbePassed({ ...result, observedToolCalls: [] }),
    ).toThrow(/no tool/);
    // The proposal must come from its own (third) question's turn.
    const wrongTurn = {
      ...result,
      turns: result.turns.map((turn, index) =>
        index === 0
          ? { ...turn, proposals: [...turn.proposals, result.proposal!] }
          : index === 2
            ? { ...turn, proposals: [] }
            : turn,
      ),
    };
    expect(() => assertProbePassed(wrongTurn)).toThrow(/third/);
  });

  it("passes as a plain node script without the paid switch", () => {
    const env = { ...process.env };
    delete env.PAID_RUN;
    delete env.GM_PROBE_MODEL;
    const output = execFileSync(
      process.execPath,
      [fileURLToPath(new URL("./probe.ts", import.meta.url))],
      { encoding: "utf8", env, timeout: 20000 },
    );
    expect(output).toContain("GM assistant probe (stand-in): PASS");
    expect(output).toContain(FERRY_NPC_NAME);
    expect(output).toContain(NUDGE_WORD);
  }, 30000);
});

describe("gm assistant probe against the stack's gateway (#415)", () => {
  it("seeds the invented campaign through the stack's API and asks the three questions over HTTP", async () => {
    vi.stubEnv("PAID_RUN", "1");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const stack = fakeStack();

    const result = await runGmAssistantProbe({
      model: STACK_MODEL,
      stack: stack.config,
      realFetch: stack.fetch,
    });

    expect(result.mode).toBe("real");
    expect(result.model).toBe(STACK_MODEL);
    // The campaign was seeded, then the assistant was asked over the
    // gateway with the GM's own token and the site's anon key.
    expect(stack.seeded).toEqual([
      "worlds",
      "campaigns",
      "campaign_members",
      "world_npcs",
      "chat_channels",
      "chat_posts",
      "assistant_conversations",
      "assistant_settings",
    ]);
    expect(stack.chatRequests).toHaveLength(3);
    // Each paid session seeds fresh ids, so a preflight and the paid run
    // that follows it never collide on the fixture's primary keys.
    const seededConversationId = String(
      stack.seededRows.assistant_conversations?.[0]?.id ?? "",
    );
    expect(seededConversationId).not.toBe(PROBE_CONVERSATION_ID);
    expect(String(stack.seededRows.campaigns?.[0]?.id)).not.toBe(
      PROBE_CAMPAIGN_ID,
    );
    for (const request of stack.chatRequests) {
      expect(request.conversationId).toBe(seededConversationId);
      expect(request.authorization).toBe("Bearer probe-access-token");
      expect(request.apikey).toBe("probe-anon-key");
    }
    // The model the run named is the one the server was told to use.
    expect(stack.modelUsedByServer()).toBe(STACK_MODEL);

    // The same three proofs as the stand-in run, from the stack's answers.
    expect(result.turns[0].replyText).toContain(FERRY_NPC_NAME);
    expect(result.turns[1].replyText.toLowerCase()).toContain(NUDGE_WORD);
    expect(result.proposal).toMatchObject({ kind: "npc", state: "pending" });
    expect(result.chatPosts).toEqual({ before: 2, after: 2 });
    expect(() => assertProbePassed(result)).not.toThrow();

    // A paid run cannot see the model's stream, so it names no token use
    // rather than reporting a made-up one.
    expect(result.usageTotals).toEqual({});
  });

  it("fails a run whose assistant wrote a chat post", async () => {
    vi.stubEnv("PAID_RUN", "1");
    // A stack whose assistant posted while it answered.
    const stack = fakeStack({ postsAfterRun: 3 });

    await expect(
      runGmAssistantProbe({
        model: STACK_MODEL,
        stack: stack.config,
        realFetch: stack.fetch,
      }),
    ).rejects.toThrow(/wrote a chat post/);
  });

  it("refuses an unnamed paid run before calling the stack, so the server cannot pick its own model", async () => {
    vi.stubEnv("PAID_RUN", "1");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const stack = fakeStack();
    const countingFetch = vi.fn(stack.fetch);

    await expect(
      runGmAssistantProbe({ stack: stack.config, realFetch: countingFetch }),
    ).rejects.toThrow(/name the model/);
    expect(countingFetch).not.toHaveBeenCalled();
  });

  it("runs a paid run after a preflight on the same stack without a seeding collision", async () => {
    vi.stubEnv("PAID_RUN", "1");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const stack = fakeStack();

    // The documented flow: preflight first, then the approved paid run.
    // The fake stack refuses duplicate primary keys like the real one.
    const report = await runGmAssistantProbePreflight({
      model: STACK_MODEL,
      stack: stack.config,
      realFetch: stack.fetch,
    });
    const result = await runGmAssistantProbe({
      model: STACK_MODEL,
      stack: stack.config,
      realFetch: stack.fetch,
    });

    expect(report.model).toBe(STACK_MODEL);
    expect(result.mode).toBe("real");
    expect(result.model).toBe(STACK_MODEL);
    // Fresh ids each session: the paid run seeded its own campaign.
    expect(String(stack.seededRows.campaigns?.[1]?.id)).not.toBe(
      report.campaignId,
    );
  });
});

describe("gm assistant probe preflight (#415)", () => {
  it("reports the campaign it seeds and the model the paid run would use, and calls no model", async () => {
    vi.stubEnv("PAID_RUN", "1");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const stack = fakeStack();

    const report = await runGmAssistantProbePreflight({
      model: STACK_MODEL,
      stack: stack.config,
      realFetch: stack.fetch,
    });

    expect(report).toMatchObject({
      stackUrl: stack.config.url,
      campaignId: String(stack.seededRows.campaigns?.[0]?.id),
      conversationId: String(
        stack.seededRows.assistant_conversations?.[0]?.id,
      ),
      channelId: String(stack.seededRows.chat_channels?.[0]?.id),
      model: STACK_MODEL,
      supportsTools: true,
      endpointHost: "openrouter.ai",
    });
    expect(report.campaignId).not.toBe(PROBE_CAMPAIGN_ID);
    expect(report.conversationId).not.toBe(PROBE_CONVERSATION_ID);
    expect(report.channelId).not.toBe(PROBE_CHANNEL_ID);
    // No chat call: a preflight proves the settings without spending.
    expect(stack.chatRequests).toHaveLength(0);
  });

  it("refuses a named real model without the paid switch, and calls nothing", async () => {
    vi.stubEnv("PAID_RUN", "");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const stack = fakeStack();
    const countingFetch = vi.fn(stack.fetch);

    await expect(
      runGmAssistantProbePreflight({
        model: STACK_MODEL,
        stack: stack.config,
        realFetch: countingFetch,
      }),
    ).rejects.toThrow(/paid run/);
    expect(countingFetch).not.toHaveBeenCalled();
  });

  it("refuses a stack whose assistant offers no model that takes tools", async () => {
    vi.stubEnv("PAID_RUN", "1");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const stack = fakeStack({
      models: [{ id: "no-tools-model", supports_tools: false }],
    });

    await expect(
      runGmAssistantProbePreflight({
        model: "no-tools-model",
        stack: stack.config,
        realFetch: stack.fetch,
      }),
    ).rejects.toThrow(/take tools/);
    expect(stack.chatRequests).toHaveLength(0);
    // A refused model is never written into the seeded settings.
    expect(stack.modelUsedByServer()).toBeNull();
  });

  it("refuses a model the server's allow-list does not carry", async () => {
    vi.stubEnv("PAID_RUN", "1");
    vi.stubEnv("GM_PROBE_MODEL", "");
    const stack = fakeStack();

    await expect(
      runGmAssistantProbePreflight({
        model: "not-on-this-server",
        stack: stack.config,
        realFetch: stack.fetch,
      }),
    ).rejects.toThrow(/not in the server's allowed models/);
    expect(stack.modelUsedByServer()).toBeNull();
  });
});

describe("gm assistant probe parses a recorded answer (#415)", () => {
  it("reads the recorded answer's text and the proposal it saved, as the run does", () => {
    const answer = parseChatSse(RECORDED_ANSWER);

    expect(answer.error).toBeNull();
    expect(answer.text).toBe(RECORDED_ANSWER_TEXT);
    expect(answer.proposals).toHaveLength(1);
    const [proposal] = answer.proposals;
    expect(proposal).toMatchObject({
      kind: "npc",
      state: "pending",
      problem: null,
      proposalId: "probe-proposal-1",
    });
    expect(proposal.proposal).toMatchObject({
      kind: "npc",
      name: PROPOSED_NPC_NAME,
      voice: PROPOSED_NPC_VOICE,
    });
    // The recorded proposal is the same one the stand-in run saves, so a
    // paid run's parse is proven on a recording rather than a guess.
    expect(checkAssistantProposal(proposal.proposal)).toEqual({
      ok: true,
      proposal: proposal.proposal,
    });
  });

  it("reports the assistant's own error event instead of an empty answer", () => {
    const answer = parseChatSse(
      'data: {"type":"error","code":"UPSTREAM_ERROR","ref":"abc123"}\n\ndata: [DONE]\n\n',
    );

    expect(answer.error).toBe("UPSTREAM_ERROR (ref abc123)");
    expect(answer.text).toBe("");
    expect(answer.proposals).toEqual([]);
  });
});

/** The text the recorded answer streams before its proposal. */
const RECORDED_ANSWER_TEXT = "Here is a harbour pilot for you.";

/** One chat call the fake stack received. */
interface RecordedChatRequest {
  conversationId: string;
  message: string;
  authorization: string | null;
  apikey: string | null;
}

/** What a fake stack holds and what the probe did to it. */
interface FakeStack {
  config: { url: string; anonKey: string; serviceRoleKey: string };
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** The tables the probe seeded, in order. */
  seeded: string[];
  /** The rows seeded per table, in insert order. */
  seededRows: Record<string, Array<Record<string, unknown>>>;
  /** The chat calls the assistant's route received, in order. */
  chatRequests: RecordedChatRequest[];
  /** The model the probe wrote into the GM's settings row, or null. */
  modelUsedByServer: () => string | null;
}

/**
 * A fake local stack: the gateway's auth, PostgREST and functions routes,
 * answering in process, so the probe's paid-run path can be driven with
 * no stack and no model. It holds the rows the probe seeds, its own two
 * posts, and answers the assistant's three questions the way a model
 * that read the campaign would.
 */
function fakeStack(
  options: {
    /** What the assistant's models route reports. */
    models?: Array<{ id: string; supports_tools: boolean }>;
    /** How many posts its chat route reports after the run. */
    postsAfterRun?: number;
  } = {},
): FakeStack {
  const models = options.models ?? [
    { id: STACK_MODEL, supports_tools: true },
  ];
  const config = {
    url: "http://localhost:8000",
    anonKey: "probe-anon-key",
    serviceRoleKey: "probe-service-role-key",
  };
  const seeded: string[] = [];
  const seededRows: Record<string, Array<Record<string, unknown>>> = {};
  const seenPks = new Set<string>();
  const chatRequests: RecordedChatRequest[] = [];
  let settingsModel: string | null = null;
  let chatCount = 0;
  const encoder = new TextEncoder();
  const sse = (payloads: unknown[]): Response =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const payload of payloads) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          }
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );

  const fetchImpl = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers);
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    if (url.pathname === "/auth/v1/health") return Response.json({});
    if (url.pathname === "/auth/v1/admin/users" && method === "POST") {
      return Response.json({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    }
    if (url.pathname === "/auth/v1/token") {
      return Response.json({ access_token: "probe-access-token" });
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      if (method === "POST") {
        const rows = (Array.isArray(body) ? body : [body]) as Array<
          Record<string, unknown>
        >;
        // Like the real tables: a second insert of the same primary key
        // is refused, so reseeding fixed ids fails here as it would live.
        const pks = rows.map((row) => {
          if (typeof row.id === "string") return `${table}:${row.id}`;
          if (table === "campaign_members")
            return `${table}:${String(row.campaign_id)}:${String(row.user_id)}`;
          if (table === "assistant_settings")
            return `${table}:${String(row.campaign_id)}:${String(row.gm_id)}`;
          return `${table}:${JSON.stringify(row)}`;
        });
        if (pks.some((pk) => seenPks.has(pk))) {
          return Response.json(
            { message: "duplicate key value violates unique constraint" },
            { status: 409 },
          );
        }
        for (const pk of pks) seenPks.add(pk);
        seeded.push(table);
        seededRows[table] = [...(seededRows[table] ?? []), ...rows];
        if (table === "assistant_settings") {
          settingsModel = (rows[0]?.model as string | null) ?? null;
        }
        return Response.json(rows, { status: 201 });
      }
      if (table === "chat_posts") {
        const count = chatRequests.length > 0
          ? (options.postsAfterRun ?? 2)
          : 2;
        return Response.json(
          Array.from({ length: count }, (_, index) => ({ id: `post-${index}` })),
        );
      }
      return Response.json([]);
    }
    if (url.pathname === "/functions/v1/gm-assistant/models") {
      return Response.json({
        endpointHost: "openrouter.ai",
        models: models.map((model) => ({
          id: model.id,
          context_tokens: 16384,
          supports_images: false,
          supports_tools: model.supports_tools,
        })),
      });
    }
    if (url.pathname === "/functions/v1/gm-assistant/chat") {
      chatRequests.push({
        conversationId: String(body.conversationId ?? ""),
        message: String(body.message ?? ""),
        authorization: headers.get("authorization"),
        apikey: headers.get("apikey"),
      });
      chatCount += 1;
      if (chatCount === 1) {
        return sse([
          { content: `The ferry-keeper is ${FERRY_NPC_NAME}.` },
        ]);
      }
      if (chatCount === 2) {
        return sse([
          { content: `Nudge the ${NUDGE_WORD} tide at the bell.` },
        ]);
      }
      return sse([
        { content: RECORDED_ANSWER_TEXT },
        {
          type: "proposal",
          proposalId: "probe-proposal-1",
          messageId: "probe-message-1",
          kind: "npc",
          state: "pending",
          proposal: {
            kind: "npc",
            name: PROPOSED_NPC_NAME,
            voice: PROPOSED_NPC_VOICE,
          },
        },
      ]);
    }
    return new Response("not found", { status: 404 });
  };

  return {
    config,
    fetch: fetchImpl,
    seeded,
    seededRows,
    chatRequests,
    modelUsedByServer: () => settingsModel,
  };
}
