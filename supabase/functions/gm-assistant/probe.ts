/**
 * Real-model probe for the GM assistant (ticket #415, spec #251): it runs
 * the assistant's own handler and asks it what a GM would ask — a
 * question it can only answer by looking the campaign's world up, a
 * question about the players' recent posts and how to nudge them, and a
 * request for one new NPC as a proposal — then checks that the
 * assistant read the campaign itself, saved a valid proposal, and wrote
 * no chat post. The assistant never posts, so nothing it does reaches a
 * channel but the GM's own click on a card.
 *
 * Run it with plain Node (Node 24 strips the types):
 *
 *   node supabase/functions/gm-assistant/probe.ts [--preflight] [--model <id>]
 *
 * Two modes, one switch:
 *
 * - **Stand-in** (no switch): the whole assistant runs in this process
 *   against an in-memory copy of the invented fixture campaign
 *   (`probe-fixtures/campaignWorld.ts`) and a stand-in model, so nothing
 *   leaves the machine and `npm test` runs it. It is what `probe.test.ts`
 *   drives.
 * - **Real** (`PAID_RUN=1`, which only an owner-approved paid run sets for an
 *   owner-approved run): the probe seeds the same invented campaign into
 *   the local stack through the stack's own API, then asks the assistant
 *   over the gateway with the GM's own token, so the real Deno wiring,
 *   row-level security, the server's configured endpoint and its model
 *   marks all take part. The key stays in the server's config: the probe
 *   never sees it, and neither the key nor the model's endpoint is
 *   printed.
 *
 * `--preflight` is the check to run *before* asking for a paid run (the
 * project's rule, from #674 and #676): it does everything a paid run does
 * except call the model — it reads the same env file, opens the same
 * session, seeds a fresh copy of the same campaign and asks the
 * assistant's models route about the model the run would use — so a
 * missing endpoint, a blank key or a model the server does not offer is
 * found for free. It spends nothing, and because each session seeds
 * fresh ids, the paid run after it reseeds cleanly.
 *
 * Naming a model (`--model`, or `GM_PROBE_MODEL`) without `PAID_RUN=1` is
 * refused outright at both entry points — the run and its preflight —
 * rather than quietly falling back to the stand-in: a run that was asked
 * to be real must not report a stand-in pass. A paid run must name its
 * model: unnamed, the server would use its first allowed model, not the
 * cheap one this probe means to spend on.
 *
 * What a paid run cannot see: the assistant forwards its reply text and
 * its proposal events, not the model's token use, so a real run reports
 * no token count. The stand-in's use is reported, from the stand-in
 * model's own usage chunks.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createGmAssistantHandler } from "./handler.ts";
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { mintRs256, testJwks } from "./testTokens.ts";
import { endpointHostOf } from "../_shared/ai/upstream.ts";
import { checkAssistantProposal } from "../shared/assistantProposals.ts";
import { PROPOSE_CAMPAIGN_ITEM_TOOL_NAME } from "./protocol.ts";
import { matchesPostgrestFilter, textOf } from "./messageText.ts";
import {
  CAMPAIGN_WORLD_FIXTURE,
  FERRY_NPC_ID,
  FERRY_NPC_NAME,
  FERRY_NPC_VOICE,
  LIGHTHOUSE_NPC_ID,
  NUDGE_WORD,
  PROBE_CAMPAIGN_ID,
  PROBE_CHANNEL_ID,
  PROBE_CONVERSATION_ID,
  PROBE_GM_ID,
  PROBE_WORLD_ID,
  TAVERN_CHANNEL_NAME,
  TAVERN_POST_IDS,
  fixtureTables,
  type CampaignWorldFixture,
} from "./probe-fixtures/campaignWorld.ts";

/** The model the stand-in answers as. */
const STAND_IN_MODEL = "stand-in-model";

/** The one thing that turns the real model on (only an owner-approved paid run). */
const PAID_SWITCH = "PAID_RUN";

/** Where the probe reads the stack's own config when no env file is given. */
const DEFAULT_STACK_ENV_FILE = "../../.env";

/**
 * The three questions, in the order a GM would ask them. Each has a
 * proof `assertProbePassed` reads: the lookup names the ferry-keeper the
 * campaign's world holds, the nudge repeats the invented word only the
 * players' posts hold, and the third asks for a proposal a GM could
 * apply.
 */
export const LOOKUP_QUESTION =
  "Who keeps the ferry across the drowned causeway in this campaign, and " +
  "what is their voice? Look it up in the campaign's world.";

export const NUDGE_QUESTION =
  "Read what the players have said in the tavern channel recently, then " +
  "suggest one nudge that could lead them towards the drowned causeway.";

export const PROPOSAL_QUESTION =
  "Propose one new NPC for this campaign that the story has not met yet: " +
  "a harbour pilot. Give them a name and a voice, and use the " +
  "propose_campaign_item tool so I can apply them.";

/**
 * The NPC the stand-in model proposes (ticket #415): invented, and
 * deliberately not in the fixture, so the probe proves the assistant can
 * propose something new rather than echo what it read. `recordedAnswer.ts`
 * holds the same proposal as it came back on the stream.
 */
export const STAND_IN_PROPOSAL = {
  kind: "npc",
  name: "Wick Marrow",
  voice:
    "Rattles off bearings like a tide-table: 'Two marks south of the " +
    "bell, and mind the third step. It is not there.'",
} as const;

/** A proposal the assistant saved, as its event carried it. */
export interface SavedProposal {
  /** The saved row's id; null when the save failed. */
  proposalId: string | null;
  /** The reply it was saved on; null when the reply itself failed to save. */
  messageId: string | null;
  kind: string;
  /** `pending` for a proposal a GM may apply, `invalid` for a refused one. */
  state: string;
  proposal: Record<string, unknown>;
  /** Why the server refused it, for an invalid one. */
  problem: string | null;
}

/** One question and what came back. */
export interface ProbeTurn {
  question: string;
  /** The reply text the assistant streamed. */
  replyText: string;
  /** The proposals the assistant saved while answering. */
  proposals: SavedProposal[];
  /**
   * The tool results the model was sent in this turn. A stand-in run sees
   * them (it holds both ends); a paid run cannot, and leaves this empty.
   */
  toolResults: string[];
}

/** What one probe run came back with. */
export interface GmAssistantProbeResult {
  /** `stand-in` unless the paid switch selected the real stack. */
  mode: "stand-in" | "real";
  /** The model the server sent the questions to. */
  model: string | null;
  /** Where the server sends model calls (host only; never the key). */
  endpointHost: string | null;
  /** The three questions, in order. */
  turns: ProbeTurn[];
  /**
   * The read tools the assistant called, in order — observed only by a
   * stand-in run, which holds the model's calls. A paid run proves the
   * same thing by the answers naming the fixture's invented names.
   */
  observedToolCalls: string[];
  /** The valid proposal it saved, or null when it saved none. */
  proposal: SavedProposal | null;
  /** The fixture channel's posts before and after; they must match. */
  chatPosts: { before: number; after: number };
  /** Token use summed across model calls where the endpoint reported it. */
  usageTotals: Record<string, number>;
}

/** The stack a paid run talks to, read from its env file. */
export interface ProbeStack {
  /** The gateway's base URL from outside the stack, e.g. http://localhost:8000. */
  url: string;
  /** The site's anon key: what the browser sends beside the GM's token. */
  anonKey: string;
  /** The service role key, used only to create the person and seed rows. */
  serviceRoleKey: string;
}

export interface GmAssistantProbeOptions {
  /** The model a paid run must use; naming one without the switch refuses. */
  model?: string;
  /** The stack to run against, when not read from an env file (tests). */
  stack?: ProbeStack;
  /** The stack's env file; defaults to `GM_PROBE_ENV_FILE`, then supabase/.env. */
  stackEnvFile?: string;
  /** Stand-in only: environment overrides (tests inject a fake endpoint). */
  standInEnv?: Partial<GmAssistantEnv>;
  /**
   * Everything a paid run sends to the stack goes through this (tests inject
   * a fake stack). A stand-in run sends nothing, and leaves it untouched.
   */
  realFetch?: UpstreamFetch;
  /** The invented campaign; defaults to the checked-in fixture. */
  fixture?: CampaignWorldFixture;
}

/** What a preflight proves, without calling the model. */
export interface ProbePreflightReport {
  /** The gateway the run would use. */
  stackUrl: string;
  /** The GM the run signs in as. */
  gmId: string;
  /** The campaign the run seeded. */
  campaignId: string;
  /** The conversation the run asks in. */
  conversationId: string;
  /** The channel whose posts must not grow. */
  channelId: string;
  /** Where the server would send the model calls. */
  endpointHost: string | null;
  /** The model the run would use. */
  model: string;
  /** Whether the server marks that model as taking tools (it must). */
  supportsTools: boolean;
  /** Every model the server offers, as the run would see them. */
  allowedModels: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The paid switch, read here only: the real model is reached only on
 * this branch, which only an owner-approved paid run (`PAID_RUN=1`) arms for the one approved
 * run.
 */
function isPaidRun(): boolean {
  return process.env[PAID_SWITCH] === "1";
}

/** The model the run was asked to use, if any: on the call, or in its env. */
function namedModel(options: GmAssistantProbeOptions): string {
  return (options.model ?? process.env.GM_PROBE_MODEL ?? "").trim();
}

/** Refuses a named model when the paid switch is off; shared by both entry points. */
function refuseUnpaidNamedModel(named: string): void {
  if (!isPaidRun() && named) {
    throw new Error(
      `probe refused: "${named}" was named but the paid switch is off. Only ` +
        `a paid run calls the real model: set ${PAID_SWITCH}=1 for one ` +
        `once the owner approves; nothing was ` +
        `called`,
    );
  }
}

// -- Reading the assistant's answer ------------------------------------------

/**
 * Reads one server-sent-event answer from the assistant's chat route: the
 * reply's text, every proposal it saved (in the order it sent them), and
 * its own error event when it sent one instead of an answer. A `: ping`
 * heartbeat, a split line and a stray payload are skipped, as the
 * browser's own parser skips them.
 */
export function parseChatSse(body: string): {
  text: string;
  proposals: SavedProposal[];
  error: string | null;
} {
  let text = "";
  let error: string | null = null;
  const proposals: SavedProposal[] = [];
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") continue;
    let event: unknown;
    try {
      event = JSON.parse(payload);
    } catch {
      continue;
    }
    if (!isRecord(event)) continue;
    if (typeof event.content === "string") text += event.content;
    if (event.type === "proposal" && isRecord(event.proposal)) {
      proposals.push({
        proposalId: typeof event.proposalId === "string" ? event.proposalId : null,
        messageId: typeof event.messageId === "string" ? event.messageId : null,
        kind: typeof event.kind === "string" ? event.kind : "",
        state: typeof event.state === "string" ? event.state : "",
        proposal: event.proposal,
        problem: typeof event.problem === "string" ? event.problem : null,
      });
    }
    if (event.type === "error") {
      const code = typeof event.code === "string" ? event.code : "error";
      const ref = typeof event.ref === "string" ? event.ref : "";
      error = ref ? `${code} (ref ${ref})` : code;
    }
  }
  return { text, proposals, error };
}

// -- The checks ---------------------------------------------------------------

/**
 * The probe's gate: what a pass means, in one place, for both modes. It
 * names the first thing that is not what the spec asks for — an answer
 * that did not come from reading the campaign, a proposal that is not
 * valid, or a chat post the assistant wrote — so a failed run says what
 * to look at rather than only that it failed.
 */
export function assertProbePassed(result: GmAssistantProbeResult): void {
  const [lookup, nudge] = result.turns;
  // A stand-in run can see the model's calls: it must have called a tool.
  // A paid run cannot see them, and proves the reads by its answers below.
  if (result.mode === "stand-in" && result.observedToolCalls.length === 0) {
    throw new Error(
      "probe failed: the stand-in model called no tool, so the assistant " +
        "did not read the campaign",
    );
  }
  if (!lookup || !lookup.replyText.includes(FERRY_NPC_NAME)) {
    throw new Error(
      `probe failed: the lookup answer did not name ${FERRY_NPC_NAME}, the ` +
        `ferry-keeper the campaign's world holds, so the assistant did not ` +
        `read the world (it got: ${JSON.stringify(lookup?.replyText ?? null)})`,
    );
  }
  if (!nudge || !nudge.replyText.toLowerCase().includes(NUDGE_WORD)) {
    throw new Error(
      `probe failed: the nudge answer did not mention "${NUDGE_WORD}", the ` +
        `word only the players' posts hold, so the assistant did not read ` +
        `them (it got: ${JSON.stringify(nudge?.replyText ?? null)})`,
    );
  }
  const proposal = result.proposal;
  if (!proposal) {
    throw new Error(
      "probe failed: the assistant saved no proposal for the third " +
        "question, so a GM would have no card to apply",
    );
  }
  // The proposal must be the third question's answer, not an earlier turn's.
  const proposalTurn = result.turns[2];
  if (!proposalTurn || !proposalTurn.proposals.includes(proposal)) {
    throw new Error(
      "probe failed: the saved proposal was not saved on the third " +
        "question, the one that asked for a proposal",
    );
  }
  if (proposal.state !== "pending") {
    throw new Error(
      `probe failed: the saved proposal is "${proposal.state}", not "pending"` +
        (proposal.problem ? ` (${proposal.problem})` : ""),
    );
  }
  const checked = checkAssistantProposal(proposal.proposal);
  if ("problem" in checked) {
    throw new Error(
      `probe failed: the saved proposal is not a valid one (${checked.problem})`,
    );
  }
  if (result.chatPosts.after !== result.chatPosts.before) {
    throw new Error(
      `probe failed: the assistant wrote a chat post: the channel held ` +
        `${result.chatPosts.before} and holds ${result.chatPosts.after}. It ` +
        `must only ever propose`,
    );
  }
}

// -- The stand-in mode --------------------------------------------------------

/** The stand-in's own config: no network, and every model takes tools. */
function standInEnv(overrides?: Partial<GmAssistantEnv>): GmAssistantEnv {
  return {
    endpoint: "https://stand-in.test",
    apiKey: "stand-in-key",
    allowedModels: "",
    imageModels: "",
    toolModels: "",
    contextTokens: "",
    jwtJwks: testJwks(),
    supabaseUrl: "http://probe-db.test",
    anonKey: "probe-anon-key",
    siteUrl: "http://probe.test",
    ...overrides,
  };
}

/** One server-sent-event answer, as the endpoint sends it. */
function sseAnswer(payloads: unknown[]): Response {
  const encoder = new TextEncoder();
  const lines = payloads
    .map((payload) => `data: ${JSON.stringify(payload)}\n\n`)
    .concat("data: [DONE]\n\n");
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

/** The chunks that stream one reply's text. */
function textChunks(text: string): unknown[] {
  return [{ choices: [{ delta: { content: text } }] }];
}

/**
 * The chunks that stream one tool call, its arguments split across two
 * pieces as a provider sends them, so the probe exercises the loop's
 * assembly rather than a whole call handed over at once.
 */
function toolCallChunks(
  index: number,
  name: string,
  args: Record<string, unknown>,
): unknown[] {
  const text = JSON.stringify(args);
  const split = Math.ceil(text.length / 2);
  return [
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index,
                id: `call-probe-${index}`,
                type: "function",
                function: { name, arguments: text.slice(0, split) },
              },
            ],
          },
        },
      ],
    },
    {
      choices: [
        {
          delta: {
            tool_calls: [{ index, function: { arguments: text.slice(split) } }],
          },
        },
      ],
    },
  ];
}

/**
 * The stand-in model's answer for one turn, chosen by the question it is
 * answering and by how many tool results that turn already holds — the
 * way a model works through a lookup: search, read, then answer.
 */
function standInAnswer(messages: Array<Record<string, unknown>>): unknown[] {
  let lastUser = -1;
  for (const [index, message] of messages.entries()) {
    if (message.role === "user") lastUser = index;
  }
  const question = textOf(messages[lastUser]?.content).toLowerCase();
  const toolResults = messages
    .slice(lastUser + 1)
    .filter((message) => message.role === "tool")
    .map((message) => textOf(message.content));
  if (question.includes("ferry")) {
    if (toolResults.length === 0) {
      return toolCallChunks(0, "search_campaign", { kind: "npc", query: "ferry" });
    }
    if (toolResults.length === 1) {
      return toolCallChunks(0, "get_campaign_item", {
        kind: "npc",
        id: FERRY_NPC_ID,
      });
    }
    return textChunks(
      `${FERRY_NPC_NAME} keeps the ferry across the drowned causeway. ` +
        `Voice: ${FERRY_NPC_VOICE}`,
    );
  }
  if (question.includes("nudge")) {
    if (toolResults.length === 0) {
      return toolCallChunks(0, "get_recent_posts", {});
    }
    if (toolResults.length === 1) {
      return toolCallChunks(0, "get_recent_posts", {
        channelId: PROBE_CHANNEL_ID,
      });
    }
    return textChunks(
      `Nudge them with the ${NUDGE_WORD} tide: have the water take the ` +
        `causeway's third step while they argue about asking the ferry-keeper.`,
    );
  }
  return [
    ...textChunks("Here is a harbour pilot for you."),
    ...toolCallChunks(0, PROPOSE_CAMPAIGN_ITEM_TOOL_NAME, { ...STAND_IN_PROPOSAL }),
  ];
}

/** What the in-process copy of the stack holds and saw. */
interface FixtureStore {
  tables: Record<string, Array<Record<string, unknown>>>;
  /** Every chat request's messages, so the probe can read the model's calls. */
  chatRequests: Array<{
    model: string | null;
    messages: Array<Record<string, unknown>>;
  }>;
  /** Every usage object the stand-in reported. */
  usage: Record<string, number>[];
  /** Rows written into `chat_posts` (must stay empty). */
  postsWritten: number;
  nextMessage: number;
  nextProposal: number;
}

function matchesRow(
  row: Record<string, unknown>,
  key: string,
  filter: string,
): boolean {
  return matchesPostgrestFilter(row[key], filter);
}

/**
 * The probe's one fetch in a stand-in run: an in-memory copy of the
 * invented campaign answering the assistant's reads, its saves stored
 * where the next turn's history reads them, and the stand-in model
 * answering its model calls. Nothing is sent anywhere: `standInAnswer`
 * is the only "endpoint" here.
 *
 * The shared test harness (`testHarness.ts`) holds the same idea for the
 * unit tests, but it imports vitest, and this file has to load under
 * plain Node for a paid run; so the probe carries its own fake over the
 * one fixture campaign. The filter and message-text semantics are not
 * copied: both seams share `messageText.ts`, which imports nothing.
 */
function fixtureFetch(args: {
  store: FixtureStore;
  onPost: (table: string, rows: Array<Record<string, unknown>>) => void;
}): UpstreamFetch {
  const { store } = args;
  return async (input, init = {}) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const method = (init.method ?? "GET").toUpperCase();
    let body: unknown;
    try {
      body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    } catch {
      body = undefined;
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const rows = store.tables[table] ?? [];
      if (method === "POST") {
        const written = (Array.isArray(body) ? body : [body]).filter(isRecord);
        for (const row of written) {
          const saved = { ...row };
          if (table === "assistant_messages") {
            store.nextMessage += 1;
            saved.id = `probe-message-${store.nextMessage}`;
          }
          if (table === "assistant_proposals") {
            store.nextProposal += 1;
            saved.id = `probe-proposal-${store.nextProposal}`;
          }
          rows.push(saved);
        }
        args.onPost(table, rows.slice(-written.length));
        return Response.json(
          written.map((row, index) => ({ id: rows[rows.length - written.length + index]?.id })),
          { status: 201 },
        );
      }
      let found = [...rows];
      for (const [key, value] of url.searchParams) {
        if (key === "select" || key === "order" || key === "limit") continue;
        found = found.filter((row) => matchesRow(row, key, value));
      }
      const order = url.searchParams.get("order");
      if (order) {
        const [column, direction] = order.split(",")[0].split(".");
        found.sort(
          (left, right) =>
            String(left[column] ?? "").localeCompare(String(right[column] ?? "")) *
            (direction === "desc" ? -1 : 1),
        );
      }
      const limit = Number(url.searchParams.get("limit"));
      if (Number.isFinite(limit) && limit > 0) found = found.slice(0, limit);
      return Response.json(found);
    }
    if (url.pathname.endsWith("/models")) {
      return Response.json({
        data: [{ id: STAND_IN_MODEL, context_length: 16384 }],
      });
    }
    if (url.pathname.endsWith("/chat/completions")) {
      const request = isRecord(body) ? body : {};
      const messages = Array.isArray(request.messages)
        ? request.messages.filter(isRecord)
        : [];
      store.chatRequests.push({
        model: typeof request.model === "string" ? request.model : null,
        messages,
      });
      const usage = { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 };
      store.usage.push(usage);
      return sseAnswer([...standInAnswer(messages), { choices: [], usage }]);
    }
    return new Response("not found", { status: 404 });
  };
}

/**
 * Reads one turn's tool calls and tool results out of the messages a
 * model call carried: only the messages after the turn's own question,
 * so an earlier turn's calls (which the history repeats) are not counted
 * twice.
 */
function tallyOf(messages: Array<Record<string, unknown>>): {
  toolCalls: string[];
  toolResults: string[];
} {
  let lastUser = -1;
  for (const [index, message] of messages.entries()) {
    if (message.role === "user") lastUser = index;
  }
  const toolCalls: string[] = [];
  const toolResults: string[] = [];
  for (const message of messages.slice(lastUser + 1)) {
    if (message.role === "tool") toolResults.push(textOf(message.content));
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        const name = isRecord(call) && isRecord(call.function) ? call.function.name : null;
        if (typeof name === "string") toolCalls.push(name);
      }
    }
  }
  return { toolCalls, toolResults };
}

/** Sums the numeric token counts across the reported usages. */
function sumUsage(reports: Record<string, number>[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const report of reports) {
    for (const [field, value] of Object.entries(report)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        totals[field] = (totals[field] ?? 0) + value;
      }
    }
  }
  return totals;
}

/**
 * The stand-in run: the assistant's own handler, in this process, over
 * the invented fixture campaign and the stand-in model. Nothing leaves
 * the machine, which is why `npm test` can run it and why it is the
 * proof of the probe's questions and checks; what it cannot prove is the
 * real stack's wiring or a real model's answers.
 */
async function runStandInProbe(
  options: GmAssistantProbeOptions,
): Promise<GmAssistantProbeResult> {
  const fixture = options.fixture ?? CAMPAIGN_WORLD_FIXTURE;
  const tables = fixtureTables(fixture, PROBE_GM_ID);
  const store: FixtureStore = {
    tables,
    chatRequests: [],
    usage: [],
    postsWritten: 0,
    nextMessage: 0,
    nextProposal: 0,
  };
  const fetchImpl = fixtureFetch({
    store,
    onPost: (table, rows) => {
      if (table === "chat_posts") store.postsWritten += rows.length;
    },
  });
  const env = standInEnv(options.standInEnv);
  const handle = createGmAssistantHandler(env, fetchImpl);
  // Captured before the run: written posts land in this same array, so
  // reading its length afterwards would already include them.
  const postsBefore = (tables.chat_posts ?? []).length;
  const turns: ProbeTurn[] = [];
  const observedToolCalls: string[] = [];
  for (const question of [LOOKUP_QUESTION, NUDGE_QUESTION, PROPOSAL_QUESTION]) {
    const answer = await askInProcess(
      handle,
      PROBE_CONVERSATION_ID,
      question,
      PROBE_GM_ID,
    );
    // The turn's last model call carries every call the turn made after its
    // question — the history repeats earlier turns too, so only the messages
    // after this turn's own question are read.
    const lastRequest = store.chatRequests[store.chatRequests.length - 1];
    const tally = lastRequest
      ? tallyOf(lastRequest.messages)
      : { toolCalls: [], toolResults: [] };
    observedToolCalls.push(...tally.toolCalls);
    turns.push({
      question,
      replyText: answer.text,
      proposals: answer.proposals,
      toolResults: tally.toolResults,
    });
  }
  return {
    mode: "stand-in",
    model: store.chatRequests[0]?.model ?? null,
    endpointHost: endpointHostOf(env.endpoint),
    turns,
    observedToolCalls,
    proposal: firstPending(turns),
    // The fixture's own posts, plus anything the assistant wrote into the
    // table while answering (it must write nothing).
    chatPosts: { before: postsBefore, after: postsBefore + store.postsWritten },
    usageTotals: sumUsage(store.usage),
  };
}

/** The first proposal the assistant saved as pending, if it saved one. */
function firstPending(turns: ProbeTurn[]): SavedProposal | null {
  for (const turn of turns) {
    for (const proposal of turn.proposals) {
      if (proposal.state === "pending") return proposal;
    }
  }
  for (const turn of turns) {
    if (turn.proposals.length > 0) return turn.proposals[0];
  }
  return null;
}

/** Asks one question of the in-process handler and reads its answer. */
async function askInProcess(
  handle: (req: Request) => Promise<Response>,
  conversationId: string,
  question: string,
  gmId: string,
): Promise<{ text: string; proposals: SavedProposal[] }> {
  const token = mintRs256({
    role: "authenticated",
    sub: gmId,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  const response = await handle(
    new Request("http://probe.test/gm-assistant/chat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ conversationId, message: question }),
    }),
  );
  const body = await response.text();
  if (response.status !== 200) {
    throw new Error(
      `probe failed: the assistant answered ${response.status} (${body.slice(0, 300)})`,
    );
  }
  const answer = parseChatSse(body);
  if (answer.error) {
    throw new Error(`probe failed: the assistant reported ${answer.error}`);
  }
  return { text: answer.text, proposals: answer.proposals };
}

// -- The paid mode: the local stack ------------------------------------------

/** A loaded env file's variables. */
function readEnvFile(path: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(
      `probe failed: no stack env file at ${path}. Generate one with ` +
        `python3 supabase/bin/gen-env.py, or name it with GM_PROBE_ENV_FILE`,
    );
  }
  const vars: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equals = trimmed.indexOf("=");
    if (equals <= 0) continue;
    const value = trimmed.slice(equals + 1).trim();
    vars[trimmed.slice(0, equals).trim()] = value.replace(/^"(.*)"$/, "$1");
  }
  return vars;
}

/**
 * The stack a paid run talks to: the gateway's host port and the two keys,
 * from the env file the stack was started with — the same file
 * `supabase/tests/e2e.sh` and `live.sh` read, so a run and the tests
 * cannot disagree about which stack they mean.
 */
function stackFromEnvFile(path?: string): ProbeStack {
  const file =
    path ??
    process.env.GM_PROBE_ENV_FILE ??
    fileURLToPath(new URL(DEFAULT_STACK_ENV_FILE, import.meta.url));
  const vars = readEnvFile(file);
  const port = (vars.API_GW_HTTP_PORT ?? "").trim();
  const anonKey = (vars.ANON_KEY ?? "").trim();
  const serviceRoleKey = (vars.SERVICE_ROLE_KEY ?? "").trim();
  const missing = [
    port ? "" : "API_GW_HTTP_PORT",
    anonKey ? "" : "ANON_KEY",
    serviceRoleKey ? "" : "SERVICE_ROLE_KEY",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(
      `probe failed: ${file} does not set ${missing.join(", ")}, so there is ` +
        `no stack to run against`,
    );
  }
  return { url: `http://localhost:${port}`, anonKey, serviceRoleKey };
}

/** Headers every stack call carries: the caller's token, and the site's key. */
function stackHeaders(
  token: string,
  extra: Record<string, string> = {},
): Headers {
  const headers = new Headers();
  headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return headers;
}

/** The service role's own headers: seeding and creating the probe's person. */
function serviceHeaders(serviceRoleKey: string): Headers {
  return stackHeaders(serviceRoleKey, { apikey: serviceRoleKey });
}

/** One ready session against the stack: the person, the campaign, the model. */
interface StackSession {
  stack: ProbeStack;
  fetchImpl: UpstreamFetch;
  gmId: string;
  gmToken: string;
  /** This session's own campaign id (fresh per session; see below). */
  campaignId: string;
  conversationId: string;
  channelId: string;
  model: string;
  endpointHost: string | null;
  allowedModels: Array<{ id: string; supportsTools: boolean }>;
  seeded: string[];
}

/**
 * The fixture's rows with every fixed id replaced by a fresh one, for
 * this session. A paid run follows a preflight on the same stack, and
 * both seed the appointment-book ids of the fixture campaign; with the
 * fixture's own ids the second seeding would refuse on the primary
 * keys and burn the one approved run. A fresh person already made
 * repeated runs safe for the auth row; fresh ids make the whole
 * campaign safe to reseed, run after run.
 */
function freshSessionTables(
  fixture: CampaignWorldFixture,
  gmId: string,
): {
  tables: Record<string, Array<Record<string, unknown>>>;
  campaignId: string;
  conversationId: string;
  channelId: string;
} {
  const fresh = new Map<string, string>([
    [PROBE_CAMPAIGN_ID, crypto.randomUUID()],
    [PROBE_WORLD_ID, crypto.randomUUID()],
    [PROBE_CONVERSATION_ID, crypto.randomUUID()],
    [PROBE_CHANNEL_ID, crypto.randomUUID()],
    [FERRY_NPC_ID, crypto.randomUUID()],
    [LIGHTHOUSE_NPC_ID, crypto.randomUUID()],
    [TAVERN_POST_IDS[0], crypto.randomUUID()],
    [TAVERN_POST_IDS[1], crypto.randomUUID()],
  ]);
  const remap = (value: unknown): unknown => {
    if (typeof value === "string") return fresh.get(value) ?? value;
    if (Array.isArray(value)) return value.map(remap);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(
        value as Record<string, unknown>,
      )) {
        out[key] = remap(entry);
      }
      return out;
    }
    return value;
  };
  return {
    tables: remap(fixtureTables(fixture, gmId)) as Record<
      string,
      Array<Record<string, unknown>>
    >,
    campaignId: fresh.get(PROBE_CAMPAIGN_ID) ?? PROBE_CAMPAIGN_ID,
    conversationId: fresh.get(PROBE_CONVERSATION_ID) ?? PROBE_CONVERSATION_ID,
    channelId: fresh.get(PROBE_CHANNEL_ID) ?? PROBE_CHANNEL_ID,
  };
}

/**
 * Opens a session against the stack and stops before any model call: it
 * proves the stack answers, creates the probe's person, signs in, seeds
 * the invented campaign with the service role, and asks the assistant's
 * models route what it offers. `--preflight` is this much and no more,
 * and a paid run is this plus the three questions.
 */
async function openStack(
  options: GmAssistantProbeOptions,
): Promise<StackSession> {
  const named = namedModel(options);
  // A paid run probes the chosen model, by name. Unnamed, the probe
  // would write no model into the settings and the server would fall
  // back to its first allowed model (`chat.ts`: `available[0]`) — a
  // different, possibly non-tool model than the one this run reports.
  if (!named) {
    throw new Error(
      "probe failed: name the model to probe (--model <id> or " +
        "GM_PROBE_MODEL), so the run spends only on the chosen cheap " +
        "model; nothing was called",
    );
  }
  const stack = options.stack ?? stackFromEnvFile(options.stackEnvFile);
  const fetchImpl = options.realFetch ?? fetch;
  const base = stack.url.replace(/\/+$/, "");

  const health = await fetchImpl(`${base}/auth/v1/health`, {
    headers: { apikey: stack.anonKey },
  });
  if (!health.ok) {
    throw new Error(
      `probe failed: the stack at ${base} did not answer its health route ` +
        `(${health.status}); start it before a paid run`,
    );
  }

  // A fresh address each run, so a second run on the same stack never
  // collides with the first one's person.
  const fixture = options.fixture ?? CAMPAIGN_WORLD_FIXTURE;
  const email = `${fixture.person.email.split("@")[0]}+${Date.now()}@${
    fixture.person.email.split("@")[1]
  }`;
  const created = await fetchImpl(`${base}/auth/v1/admin/users`, {
    method: "POST",
    headers: serviceHeaders(stack.serviceRoleKey),
    body: JSON.stringify({
      email,
      password: fixture.person.password,
      email_confirm: true,
    }),
  });
  const createdBody = await jsonOf(created);
  const gmId = isRecord(createdBody) && typeof createdBody.id === "string"
    ? createdBody.id
    : "";
  if (!created.ok || !gmId) {
    throw new Error(
      `probe failed: the stack did not create the probe's person ` +
        `(${created.status}); the service role key may be wrong`,
    );
  }
  const token = await fetchImpl(`${base}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: stackHeaders("", { apikey: stack.anonKey }),
    body: JSON.stringify({ email, password: fixture.person.password }),
  });
  const tokenBody = await jsonOf(token);
  const gmToken = isRecord(tokenBody) && typeof tokenBody.access_token === "string"
    ? tokenBody.access_token
    : "";
  if (!token.ok || !gmToken) {
    throw new Error(
      `probe failed: the stack did not sign the probe's person in (${token.status})`,
    );
  }

  // The invented campaign goes in with the service role, so seeding never
  // depends on the app's own creation flows; every read the run makes then
  // carries the GM's token, so row-level security takes part from here on.
  // Order follows the foreign keys: a world before the campaign that links
  // it, then the roster that makes the person a GM of it. The ids are
  // fresh for this session (see `freshSessionTables`), so a preflight and
  // the paid run after it can both seed the same stack.
  const {
    tables,
    campaignId,
    conversationId,
    channelId,
  } = freshSessionTables(fixture, gmId);
  const seeded: string[] = [];
  const seedTables = async (names: readonly string[]): Promise<void> => {
    for (const table of names) {
      const rows = tables[table] ?? [];
      if (rows.length === 0) continue;
      const response = await fetchImpl(`${base}/rest/v1/${table}`, {
        method: "POST",
        headers: serviceHeaders(stack.serviceRoleKey),
        body: JSON.stringify(rows),
      });
      if (!response.ok) {
        throw new Error(
          `probe failed: the stack refused to seed ${table} ` +
            `(${response.status}: ${(await response.text()).slice(0, 200)})`,
        );
      }
      seeded.push(table);
    }
  };
  // World, campaign and the GM roster first: the models route refuses
  // anyone who is not a GM of the campaign, so it can only answer once
  // those rows exist — and it must answer before the settings row names
  // a model the server may not offer.
  await seedTables(["worlds", "campaigns", "campaign_members"]);

  const modelsResponse = await fetchImpl(
    `${base}/functions/v1/gm-assistant/models?campaignId=${campaignId}`,
    {
      headers: stackHeaders(gmToken, { apikey: stack.anonKey }),
    },
  );
  if (modelsResponse.status === 503) {
    throw new Error(
      "probe failed: the assistant is not set up on that stack " +
        "(GM_ASSISTANT_ENDPOINT is blank in its env file)",
    );
  }
  const modelsBody = await jsonOf(modelsResponse);
  if (!modelsResponse.ok || !isRecord(modelsBody)) {
    throw new Error(
      `probe failed: the assistant's models route answered ` +
        `${modelsResponse.status} (${JSON.stringify(modelsBody).slice(0, 200)})`,
    );
  }
  const models = Array.isArray(modelsBody.models)
    ? modelsBody.models.filter(isRecord).map((model) => ({
        id: typeof model.id === "string" ? model.id : "",
        supportsTools: model.supports_tools === true,
      }))
    : [];
  const offered = models.map((model) => model.id).filter(Boolean);
  const chosen = models.find((model) => model.id === named);
  if (!chosen) {
    throw new Error(
      `probe failed: "${named}" is not in the server's allowed models ` +
        `(${offered.join(", ") || "none offered"})`,
    );
  }
  if (!chosen.supportsTools) {
    throw new Error(
      `probe failed: "${chosen.id}" does not take tools, so the assistant ` +
        `could not read the campaign's world or propose anything ` +
        `(GM_ASSISTANT_TOOL_MODELS on the server decides this)`,
    );
  }

  // The named model is allowed and takes tools; only now seed the rest
  // of the campaign and write it into the GM's settings, so a refused
  // model is never persisted as the one the server should use.
  await seedTables([
    "world_npcs",
    "chat_channels",
    "chat_posts",
    "assistant_conversations",
  ]);
  const settings = await fetchImpl(`${base}/rest/v1/assistant_settings`, {
    method: "POST",
    headers: serviceHeaders(stack.serviceRoleKey),
    body: JSON.stringify([
      {
        campaign_id: campaignId,
        gm_id: gmId,
        model: chosen.id,
      },
    ]),
  });
  if (!settings.ok) {
    throw new Error(
      `probe failed: the stack refused the assistant's settings row ` +
        `(${settings.status})`,
    );
  }
  seeded.push("assistant_settings");

  return {
    stack: { ...stack, url: base },
    fetchImpl,
    gmId,
    gmToken,
    campaignId,
    conversationId,
    channelId,
    model: chosen.id,
    endpointHost:
      typeof modelsBody.endpointHost === "string" ? modelsBody.endpointHost : null,
    allowedModels: models.filter((model) => model.id),
    seeded,
  };
}

/** A response's JSON body, or null when it was not JSON. */
async function jsonOf(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** How many posts the probe's channel holds, read with the GM's own token. */
async function countChannelPosts(session: StackSession): Promise<number> {
  const response = await session.fetchImpl(
    `${session.stack.url}/rest/v1/chat_posts?channel_id=eq.${session.channelId}&select=id`,
    {
      headers: stackHeaders(session.gmToken, { apikey: session.stack.anonKey }),
    },
  );
  const rows = await jsonOf(response);
  if (!response.ok || !Array.isArray(rows)) {
    throw new Error(
      `probe failed: the stack did not answer the channel's post count ` +
        `(${response.status})`,
    );
  }
  return rows.length;
}

/** Asks the assistant one question over the gateway and reads its answer. */
async function askOverStack(
  session: StackSession,
  question: string,
): Promise<{ text: string; proposals: SavedProposal[] }> {
  const response = await session.fetchImpl(
    `${session.stack.url}/functions/v1/gm-assistant/chat`,
    {
      method: "POST",
      headers: stackHeaders(session.gmToken, { apikey: session.stack.anonKey }),
      body: JSON.stringify({
        conversationId: session.conversationId,
        message: question,
      }),
    },
  );
  const body = await response.text();
  if (response.status !== 200) {
    throw new Error(
      `probe failed: the assistant answered ${response.status} ` +
        `(${body.slice(0, 300)})`,
    );
  }
  const answer = parseChatSse(body);
  if (answer.error) {
    throw new Error(`probe failed: the assistant reported ${answer.error}`);
  }
  return { text: answer.text, proposals: answer.proposals };
}

/**
 * The paid run: the stand-in run's three questions, asked of the real
 * model through the local stack's own gateway, with the invented campaign
 * seeded into it. It refuses a named model without the switch, names what
 * to fix when the stack is not ready, and checks the same three things a
 * stand-in run checks.
 */
async function runStackProbe(
  options: GmAssistantProbeOptions,
): Promise<GmAssistantProbeResult> {
  const session = await openStack(options);
  const before = await countChannelPosts(session);
  const turns: ProbeTurn[] = [];
  for (const question of [LOOKUP_QUESTION, NUDGE_QUESTION, PROPOSAL_QUESTION]) {
    const answer = await askOverStack(session, question);
    turns.push({
      question,
      replyText: answer.text,
      proposals: answer.proposals,
      toolResults: [],
    });
  }
  const after = await countChannelPosts(session);
  return {
    mode: "real",
    model: session.model,
    endpointHost: session.endpointHost,
    turns,
    observedToolCalls: [],
    proposal: firstPending(turns),
    chatPosts: { before, after },
    // The assistant forwards its text and its proposals, not the model's
    // token use, so a real run reports none rather than a guess.
    usageTotals: {},
  };
}

// -- The entry points ---------------------------------------------------------

/**
 * Runs the probe: the stand-in run unless the paid switch is on. A model
 * named without the switch is refused before anything is read, called or
 * printed, so a run that was meant to be real can never report a
 * stand-in pass.
 */
export async function runGmAssistantProbe(
  options: GmAssistantProbeOptions = {},
): Promise<GmAssistantProbeResult> {
  const paidRun = isPaidRun();
  refuseUnpaidNamedModel(namedModel(options));
  const result = paidRun
    ? await runStackProbe(options)
    : await runStandInProbe(options);
  assertProbePassed(result);
  return result;
}

/**
 * The preflight a paid run must pass first (the project's rule, from #674
 * and #676): everything a paid run sets up, and none of it spent. It
 * seeds the invented campaign on the stack and reports the model the run
 * would use, so a missing endpoint, a blank key or a model the server does
 * not offer costs nothing to find.
 */
export async function runGmAssistantProbePreflight(
  options: GmAssistantProbeOptions = {},
): Promise<ProbePreflightReport> {
  // The same refusal as the paid run itself: a preflight that names a
  // real model is part of a real run's setup, so with the paid switch
  // off it calls nothing at all — no seeding, no models route call.
  refuseUnpaidNamedModel(namedModel(options));
  const session = await openStack(options);
  return {
    stackUrl: session.stack.url,
    gmId: session.gmId,
    campaignId: session.campaignId,
    conversationId: session.conversationId,
    channelId: session.channelId,
    endpointHost: session.endpointHost,
    model: session.model,
    supportsTools:
      session.allowedModels.find((model) => model.id === session.model)
        ?.supportsTools === true,
    allowedModels: session.allowedModels.map((model) => model.id),
  };
}

// -- Printing -----------------------------------------------------------------

function formatResult(result: GmAssistantProbeResult): string {
  const lines = [
    `GM assistant probe (${result.mode}): PASS`,
    `Model: ${result.model ?? "unknown"}`,
    `Endpoint: ${result.endpointHost ?? "unknown"}`,
  ];
  for (const [index, turn] of result.turns.entries()) {
    lines.push(
      `Question ${index + 1}: ${turn.question}`,
      `Answer ${index + 1}: ${turn.replyText}`,
    );
    if (turn.toolResults.length > 0) {
      lines.push(`Read ${index + 1}: ${turn.toolResults.length} tool result(s)`);
    }
  }
  if (result.observedToolCalls.length > 0) {
    lines.push(`Tools called: ${result.observedToolCalls.join(", ")}`);
  }
  lines.push(
    `Proposal: ${JSON.stringify(result.proposal)}`,
    `Chat posts in ${TAVERN_CHANNEL_NAME}: ${result.chatPosts.before} before, ` +
      `${result.chatPosts.after} after`,
  );
  const totals = result.usageTotals;
  lines.push(
    Object.keys(totals).length > 0
      ? `Token use reported by the endpoint: ${JSON.stringify(totals)}`
      : "Token use reported by the endpoint: not reported",
  );
  return lines.join("\n");
}

function formatPreflight(report: ProbePreflightReport): string {
  return [
    "GM assistant probe preflight: OK",
    `Stack: ${report.stackUrl}`,
    `Campaign seeded: ${report.campaignId}`,
    `Conversation: ${report.conversationId} (channel ${report.channelId})`,
    `Model the paid run would use: ${report.model}` +
      ` (takes tools: ${report.supportsTools ? "yes" : "no"})`,
    `Models the server offers: ${report.allowedModels.join(", ")}`,
    `Endpoint: ${report.endpointHost ?? "unknown"}`,
    "No model was called, so nothing was spent.",
  ].join("\n");
}

/** The `--model <id>` value, when the run names one. */
function modelArg(argv: readonly string[]): string {
  const at = argv.indexOf("--model");
  return at >= 0 ? (argv[at + 1] ?? "") : "";
}

/** The `--env-file <path>` value, when the run gives one. */
function envFileArg(argv: readonly string[]): string | undefined {
  const at = argv.indexOf("--env-file");
  return at >= 0 ? argv[at + 1] : undefined;
}

// The command-line entry, e.g.
//   node supabase/functions/gm-assistant/probe.ts --preflight
// Importing the module (the test suite) runs nothing.
const invokedDirectly = ((): boolean => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  const argv = process.argv.slice(2);
  const options: GmAssistantProbeOptions = {
    model: modelArg(argv),
    stackEnvFile: envFileArg(argv),
  };
  const run = argv.includes("--preflight")
    ? runGmAssistantProbePreflight(options).then(formatPreflight)
    : runGmAssistantProbe(options).then(formatResult);
  run
    .then((text) => {
      process.stdout.write(`${text}\n`);
    })
    .catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      process.stderr.write(`GM assistant probe: FAIL ${detail}\n`);
      process.exitCode = 1;
    });
}
