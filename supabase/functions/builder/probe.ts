/**
 * Real-model probe for the builder (spec #248, ticket #327; decision
 * #328): runs the builder handler in-process against a fake database
 * holding an invented fixture ruleset, with the short invented weather
 * document in `probe-fixtures/ruleset/weather-table.md` (its licence
 * is noted at the top of that file) ticked for the conversation. It
 * asks the builder to turn the document's weather table into a new
 * oracle table, and passes only when a valid (checked, pending)
 * `propose_change` proposal for an oracle table comes back.
 *
 * Run it with plain Node (Node 24 strips the types):
 *
 *   node supabase/functions/builder/probe.ts
 *
 * By default the model is the stand-in below and nothing leaves the
 * process. The real model is called only when `PAID_RUN` is set to
 * `1` — which only `ticket.py paid-run` does, for an owner-approved
 * paid run — and then only the model calls are real (the models list
 * and the chat completions, against the server's configured endpoint
 * from `GM_ASSISTANT_ENDPOINT` and its siblings, the same config the
 * functions server uses); the database and the ticked document stay
 * the fakes here. A paid run prints the proposal and the token use
 * the endpoint reports (the probe asks for streamed usage on the
 * upstream request, stand-in and real alike, and captures whatever
 * usage the endpoint reports back).
 *
 * The handler itself is unchanged: everything probe-specific — the
 * fake database, the stand-in model, the usage capture — is the
 * injected fetch this script hands it.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { createBuilderHandler } from "./handler.ts";
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import type { RulesetChange } from "../shared/rulesetChanges.ts";
import { mintRs256, testJwks } from "../gm-assistant/testTokens.ts";

const CREATOR_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_ID = "22222222-2222-4222-8222-222222222222";
const RULESET_ID = "33333333-3333-4333-8333-333333333333";
const DOCUMENT_PATH = `${CREATOR_ID}/${RULESET_ID}/weather-table.md`;
const ORACLE_COLLECTION_ID = "oracle_collection:invented/action";
const WEATHER_TABLE_ID = "oracle_rollable:invented/action/coastal-weather";

const PROBE_MESSAGE =
  "Read the ticked weather document and turn its weather table into " +
  "a new oracle table called \"Coastal weather\" in the Action oracle " +
  "collection, with one row per roll in the document. Propose the " +
  "change with the propose_change tool.";

/** What one probe run came back with. */
export interface BuilderProbeResult {
  /** `stand-in` unless the paid switch selected the real endpoint. */
  mode: "stand-in" | "real";
  /** The model the handler chose, as sent upstream. */
  model: string | null;
  /** The checked oracle-table proposal the builder sent back. */
  proposal: RulesetChange;
  /** The reply text streamed beside the proposal. */
  replyText: string;
  /** Every usage object the endpoint reported, one per model call. */
  usageReports: unknown[];
  /** Token counts summed across `usageReports` where reported. */
  usageTotals: Record<string, number>;
}

export interface BuilderProbeOptions {
  /**
   * Call the real model. Defaults to the paid switch (`PAID_RUN=1`);
   * tests name it (or stub the env) instead of setting the switch.
   */
  paidRun?: boolean;
  /** The ticked document's text; defaults to the checked-in fixture. */
  documentText?: string;
  /** Builder env overrides (the configured endpoint in a paid run). */
  env?: Partial<BuilderEnv>;
  /** The fetch a paid run's model calls go through (tests inject). */
  realFetch?: UpstreamFetch;
}

/** The invented fixture ruleset the fake database holds. */
function fixtureContent(): Record<string, unknown> {
  return {
    _id: "invented/probe-voyages",
    type: "ruleset",
    title: "Probe Voyages",
    rules: {
      stats: {},
      condition_meters: {},
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    moves: {},
    oracles: {
      action: {
        _id: ORACLE_COLLECTION_ID,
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
                text: "Search the area",
              },
            ],
          },
        },
        collections: {},
      },
    },
    assets: {},
  };
}

function urlOf(input: string | URL | Request): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

interface UsageCapture {
  model: string | null;
  reports: unknown[];
  drains: Array<Promise<void>>;
}

/**
 * Passes an upstream chat stream through while recording every usage
 * object it reports (a final chunk normally carries one). The copy
 * for the handler is untouched; the probe's copy is drained beside it
 * and awaited before the probe reports.
 */
function captureUsage(response: Response, capture: UsageCapture): Response {
  if (!response.body) return response;
  const [forHandler, forProbe] = response.body.tee();
  capture.drains.push(
    (async () => {
      const reader = forProbe.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
        }
        buffer += decoder.decode();
      } catch {
        return;
      }
      for (const line of buffer.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice("data:".length).trim();
        if (payload === "[DONE]") continue;
        try {
          const parsed: unknown = JSON.parse(payload);
          if (isRecord(parsed) && "usage" in parsed && parsed.usage != null) {
            capture.reports.push(parsed.usage);
          }
        } catch {
          // A split or stray line: the handler skips those too.
        }
      }
    })(),
  );
  return new Response(forHandler, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** Asks a real endpoint to report streamed token use, in a paid run. */
function withUsageRequest(init: RequestInit): RequestInit {
  if (typeof init.body !== "string") return init;
  try {
    const parsed: unknown = JSON.parse(init.body);
    if (!isRecord(parsed)) return init;
    return {
      ...init,
      body: JSON.stringify({
        ...parsed,
        stream_options: { include_usage: true },
      }),
    };
  } catch {
    return init;
  }
}

/** The weather rows (`roll -> text`) a document table carries. */
function weatherRowsOf(documentText: string): Array<{ roll: number; text: string }> {
  const rows: Array<{ roll: number; text: string }> = [];
  for (const match of documentText.matchAll(
    /^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*$/gm,
  )) {
    rows.push({ roll: Number(match[1]), text: match[2] });
  }
  return rows;
}

function sseStream(payloads: unknown[]): Response {
  const encoder = new TextEncoder();
  const body = ReadableStream.from(
    payloads.map(
      (payload) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
    ),
  );
  const done = encoder.encode("data: [DONE]\n\n");
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = body.getReader();
      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        controller.enqueue(value);
      }
      controller.enqueue(done);
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

function textChunk(content: string): unknown {
  return { choices: [{ delta: { content } }] };
}

function usageChunk(usage: Record<string, number>): unknown {
  return { choices: [], usage };
}

/** One streamed tool call, its arguments split like a real provider's. */
function toolCallChunks(call: {
  id: string;
  name: string;
  arguments: string;
}): unknown[] {
  const splitAt = Math.ceil(call.arguments.length / 2);
  const pieces = [
    call.arguments.slice(0, splitAt),
    call.arguments.slice(splitAt),
  ];
  return pieces.map((piece, index) =>
    index === 0
      ? {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: call.id,
                    type: "function",
                    function: { name: call.name, arguments: piece },
                  },
                ],
              },
            },
          ],
        }
      : {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: piece } }],
              },
            },
          ],
        },
  );
}

/**
 * The stand-in model's chat answer: read the ticked document first,
 * then — with the document's text in the tool result — propose the
 * oracle table built from the rows it read. Like the real loop, the
 * proposal comes only after the read.
 */
function standInChatResponse(messages: unknown[]): Response {
  let documentText: string | null = null;
  if (Array.isArray(messages)) {
    for (const message of messages) {
      if (!isRecord(message) || message.role !== "tool") continue;
      if (typeof message.content !== "string") continue;
      try {
        const parsed: unknown = JSON.parse(message.content);
        if (isRecord(parsed) && typeof parsed.text === "string") {
          documentText = parsed.text;
        }
      } catch {
        // Not a JSON tool result; not the document read.
      }
    }
  }
  if (documentText === null) {
    return sseStream([
      ...toolCallChunks({
        id: "call-stand-in-read",
        name: "read_document",
        arguments: JSON.stringify({
          documentId: DOCUMENT_PATH,
          piece: 0,
        }),
      }),
      usageChunk({ prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 }),
    ]);
  }
  const rows = weatherRowsOf(documentText);
  const change = {
    kind: "oracle-table",
    operation: "add",
    targetId: WEATHER_TABLE_ID,
    parentId: ORACLE_COLLECTION_ID,
    object: {
      _id: WEATHER_TABLE_ID,
      type: "oracle_rollable",
      oracle_type: "table_text",
      name: "Coastal weather",
      dice: "1d6",
      rows: rows.map((row, index) => ({
        _id: `${WEATHER_TABLE_ID}.${index}`,
        roll: { min: row.roll, max: row.roll },
        text: row.text,
      })),
    },
  };
  return sseStream([
    textChunk("I read the weather table and turned it into an oracle table."),
    ...toolCallChunks({
      id: "call-stand-in-propose",
      name: "propose_change",
      arguments: JSON.stringify(change),
    }),
    usageChunk({ prompt_tokens: 150, completion_tokens: 60, total_tokens: 210 }),
  ]);
}

/**
 * The probe's one fetch: the fake database (PostgREST rows and the
 * ticked document's storage read) answered in-process; the model
 * calls answered by the stand-in, or — only in a paid run — passed to
 * the real endpoint through `realFetch`.
 */
function makeProbeFetch(args: {
  paidRun: boolean;
  realFetch: UpstreamFetch;
  documentText: string;
  capture: UsageCapture;
}): UpstreamFetch {
  let savedMessageCount = 0;
  return async (input, init = {}) => {
    const url = urlOf(input);
    const method = (init.method ?? "GET").toUpperCase();
    if (url.includes("/rest/v1/")) {
      if (url.includes("builder_conversations")) {
        return Response.json([
          {
            id: CONVERSATION_ID,
            ruleset_id: RULESET_ID,
            owner_id: CREATOR_ID,
          },
        ]);
      }
      if (url.includes("/rulesets?")) {
        return Response.json([
          {
            id: RULESET_ID,
            name: "Probe Voyages",
            creator: CREATOR_ID,
            source: "user",
            content: fixtureContent(),
            settings: {},
            copied_from: null,
          },
        ]);
      }
      if (url.includes("builder_messages") && method === "GET") {
        return Response.json([]);
      }
      if (url.includes("builder_messages") && method === "POST") {
        savedMessageCount += 1;
        return Response.json([{ id: `probe-message-${savedMessageCount}` }], {
          status: 201,
        });
      }
      if (url.includes("builder_settings")) {
        return Response.json([]);
      }
      return Response.json([]);
    }
    const storageMarker = "/storage/v1/object/builder-documents/";
    if (url.includes(storageMarker)) {
      const path = url
        .slice(url.indexOf(storageMarker) + storageMarker.length)
        .split("/")
        .map((segment) => decodeURIComponent(segment))
        .join("/");
      if (path === DOCUMENT_PATH) {
        return new Response(args.documentText, {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }
    if (url.endsWith("/models")) {
      if (!args.paidRun) {
        return Response.json({
          data: [{ id: "stand-in-model", context_length: 16384 }],
        });
      }
      return args.realFetch(input, init);
    }
    if (url.endsWith("/chat/completions")) {
      if (typeof init.body === "string") {
        try {
          const parsed: unknown = JSON.parse(init.body);
          if (isRecord(parsed) && typeof parsed.model === "string") {
            args.capture.model = parsed.model;
          }
        } catch {
          // The handler sent it; an unparsable body names no model.
        }
      }
      if (!args.paidRun) {
        let messages: unknown[] = [];
        if (typeof init.body === "string") {
          try {
            const parsed: unknown = JSON.parse(init.body);
            if (isRecord(parsed) && Array.isArray(parsed.messages)) {
              messages = parsed.messages;
            }
          } catch {
            messages = [];
          }
        }
        return captureUsage(standInChatResponse(messages), args.capture);
      }
      const response = await args.realFetch(input, withUsageRequest(init));
      return captureUsage(response, args.capture);
    }
    return new Response("not found", { status: 404 });
  };
}

/** Sums the numeric token counts across the reported usages. */
function sumUsage(reports: unknown[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const report of reports) {
    if (!isRecord(report)) continue;
    for (const [field, value] of Object.entries(report)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        totals[field] = (totals[field] ?? 0) + value;
      }
    }
  }
  return totals;
}

/**
 * Runs one probe turn through the builder handler and returns its
 * checked oracle-table proposal. Throws with the reason named when
 * the handler refuses, or no valid oracle-table proposal comes back.
 */
export async function runBuilderProbe(
  options: BuilderProbeOptions = {},
): Promise<BuilderProbeResult> {
  // The paid switch, read here only: the real endpoint below is
  // reached only on this branch, which only `ticket.py paid-run`
  // arms (it sets PAID_RUN=1 for the one approved run).
  const paidRun = options.paidRun ?? (process.env.PAID_RUN === "1");
  const documentText =
    options.documentText ??
    readFileSync(
      new URL("./probe-fixtures/ruleset/weather-table.md", import.meta.url),
      "utf8",
    );
  if (
    paidRun &&
    !(options.env?.endpoint ?? process.env.GM_ASSISTANT_ENDPOINT ?? "").trim()
  ) {
    throw new Error(
      "probe failed: PAID_RUN is set but GM_ASSISTANT_ENDPOINT is not " +
        "configured, so there is no server endpoint to call",
    );
  }
  const env: BuilderEnv = {
    endpoint: paidRun
      ? (process.env.GM_ASSISTANT_ENDPOINT ?? "")
      : "https://stand-in.test",
    apiKey: paidRun ? (process.env.GM_ASSISTANT_API_KEY ?? "") : "stand-in-key",
    allowedModels: paidRun
      ? (process.env.GM_ASSISTANT_ALLOWED_MODELS ?? "")
      : "",
    contextTokens: paidRun
      ? (process.env.GM_ASSISTANT_CONTEXT_TOKENS ?? "")
      : "",
    jwtJwks: testJwks(),
    supabaseUrl: "http://probe-db.test",
    anonKey: "probe-anon-key",
    siteUrl: "http://probe.test",
    ...options.env,
  };
  const capture: UsageCapture = { model: null, reports: [], drains: [] };
  const handle = createBuilderHandler(
    env,
    makeProbeFetch({
      paidRun,
      realFetch: options.realFetch ?? fetch,
      documentText,
      capture,
    }),
  );
  const token = mintRs256({
    role: "authenticated",
    sub: CREATOR_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  const response = await handle(
    new Request("http://probe.test/builder/chat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        conversationId: CONVERSATION_ID,
        message: PROBE_MESSAGE,
        documentIds: [DOCUMENT_PATH],
      }),
    }),
  );
  const text = await response.text();
  if (response.status !== 200) {
    throw new Error(
      `probe failed: the builder handler answered ${response.status} (${text.slice(0, 300)})`,
    );
  }
  await Promise.all(capture.drains);
  let replyText = "";
  let proposal: RulesetChange | null = null;
  const problems: string[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice("data:".length).trim();
    if (payload === "[DONE]") continue;
    let event: unknown;
    try {
      event = JSON.parse(payload);
    } catch {
      continue;
    }
    if (!isRecord(event)) continue;
    if (typeof event.content === "string") replyText += event.content;
    if (
      event.type === "proposal" &&
      isRecord(event.change) &&
      event.change.kind === "oracle-table" &&
      proposal === null
    ) {
      proposal = event.change as RulesetChange;
    }
    if (event.type === "invalid-proposal") {
      problems.push(
        typeof event.problem === "string"
          ? event.problem
          : "an invalid proposal",
      );
    }
  }
  if (!proposal) {
    throw new Error(
      "probe failed: no valid oracle-table proposal came back" +
        (problems.length > 0 ? ` (${problems.join("; ")})` : ""),
    );
  }
  return {
    mode: paidRun ? "real" : "stand-in",
    model: capture.model,
    proposal,
    replyText,
    usageReports: capture.reports,
    usageTotals: sumUsage(capture.reports),
  };
}

function formatResult(result: BuilderProbeResult): string {
  const lines = [
    `Builder probe (${result.mode}): PASS`,
    `Model: ${result.model ?? "unknown"}`,
    `Reply: ${result.replyText}`,
    `Proposal: ${JSON.stringify(result.proposal)}`,
  ];
  if (result.usageReports.length > 0) {
    lines.push(
      `Token use reported by the endpoint: ${JSON.stringify(result.usageTotals)}`,
      `Per model call: ${JSON.stringify(result.usageReports)}`,
    );
  } else {
    lines.push("Token use reported by the endpoint: not reported");
  }
  return lines.join("\n");
}

// The command-line entry: `node supabase/functions/builder/probe.ts`.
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
  runBuilderProbe()
    .then((result) => {
      process.stdout.write(`${formatResult(result)}\n`);
    })
    .catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Builder probe: FAIL ${detail}\n`);
      process.exitCode = 1;
    });
}
