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
 *   node supabase/functions/builder/probe.ts [--playset] [--preflight]
 *
 * By default the model is the stand-in below and nothing leaves the
 * process. The real model is called only when `PAID_RUN` is set to
 * `1` — which only an owner-approved paid run (`PAID_RUN=1`) does, for an owner-approved
 * paid run — and then only the model calls are real (the models list
 * and the chat completions, against the server's configured endpoint
 * from `GM_ASSISTANT_ENDPOINT` and its siblings, the same config the
 * functions server uses); the database and the ticked document stay
 * the fakes here. A paid run prints the proposal and the token use
 * the endpoint reports (the probe asks for streamed usage on the
 * upstream request in a paid run — the stand-in reports usage of its
 * own — and captures whatever usage the endpoint reports back).
 *
 * The handler itself is unchanged: everything probe-specific — the
 * fake database, the stand-in model, the usage capture — is the
 * injected fetch this script hands it.
 *
 * `--playset` (ticket #384) runs the same handler against a fake
 * database holding an invented fixture playset instead, with the
 * short invented NPC document and the small invented harbour-steps
 * map image in `probe-fixtures/playset/` (their licences are noted
 * there) ticked for the conversation. It asks the builder to propose
 * one NPC from the document and one location from the image, and
 * passes only when valid `propose_playset_item` proposals for both
 * come back, the location naming the ticked image as its map
 * background (#383). A paid playset run needs the endpoint's chosen
 * model to be one the server config marks as taking images
 * (`GM_ASSISTANT_IMAGE_MODELS`), as a ticked image only ever travels
 * to such a model (#382).
 *
 * `--preflight` (ticket #704, retro of #674 and #676) is the free check
 * to run before a paid run is approved: with the same environment a
 * paid run reads (`GM_ASSISTANT_ENDPOINT` and its siblings), it checks
 * the endpoint, key and model settings are present — printing the
 * endpoint's host and the model name, never the key — then makes one
 * minimal call to the model and exits 0 only when it answers (a 429
 * answer says rate limited). It never sets or needs `PAID_RUN`.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { createBuilderHandler } from "./handler.ts";
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import type { RulesetChange } from "../shared/rulesetChanges.ts";
import {
  checkPlaysetProposal,
  type PlaysetProposal,
} from "../shared/playsetProposals.ts";
import { mintRs256, testJwks } from "../gm-assistant/testTokens.ts";
import { errorName } from "../_shared/ai/http.ts";
import {
  endpointHostOf,
  parseAllowedModels,
} from "../_shared/ai/upstream.ts";
import { DOCUMENT_PIECE_CHARS, type BuilderTargetKind } from "./protocol.ts";
import { generateBookSizedDocument } from "./probe-fixtures/playset/bookSizedDocument.ts";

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

const PLAYSET_ID = "44444444-4444-4444-8444-444444444444";
const PLAYSET_DOCUMENT_PATH = `${CREATOR_ID}/playset-${PLAYSET_ID}/npc.md`;
const PLAYSET_IMAGE_FILENAME = "harbour-steps.png";
const PLAYSET_IMAGE_PATH =
  `${CREATOR_ID}/playset-${PLAYSET_ID}/${PLAYSET_IMAGE_FILENAME}`;

const PLAYSET_PROBE_MESSAGE =
  "Read the ticked document and propose one NPC from it with the " +
  "propose_playset_item tool. Then look at the ticked map image and " +
  "propose one location for the place it shows, again with the " +
  "propose_playset_item tool, setting mapBackgroundImageFilename to " +
  `"${PLAYSET_IMAGE_FILENAME}"` +
  ", the image's file name, so the location uses that image as its " +
  "map background.";

/**
 * The paid switch, read here only: the real endpoint is reached only
 * on this branch, which only an owner-approved paid run (`PAID_RUN=1`) arms (it sets
 * `PAID_RUN=1` for the one approved run).
 */
function isPaidRun(): boolean {
  return process.env.PAID_RUN === "1";
}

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
  /** The ticked document's text; defaults to the checked-in fixture. */
  documentText?: string;
  /** Builder env overrides (the configured endpoint in a paid run). */
  env?: Partial<BuilderEnv>;
  /** The fetch a paid run's model calls go through (tests inject). */
  realFetch?: UpstreamFetch;
}

/** What one playset probe run came back with. */
export interface PlaysetProbeResult {
  /** `stand-in` unless the paid switch selected the real endpoint. */
  mode: "stand-in" | "real";
  /** The model the handler chose, as sent upstream. */
  model: string | null;
  /** Every checked playset proposal the builder sent back. */
  proposals: PlaysetProposal[];
  /** The checked NPC proposal (from the ticked document). */
  npcProposal: Extract<PlaysetProposal, { kind: "npc" }>;
  /** The checked location proposal (from the ticked image). */
  locationProposal: Extract<PlaysetProposal, { kind: "location" }>;
  /** The reply text streamed beside the proposals. */
  replyText: string;
  /** Every usage object the endpoint reported, one per model call. */
  usageReports: unknown[];
  /** Token counts summed across `usageReports` where reported. */
  usageTotals: Record<string, number>;
}

export interface PlaysetProbeOptions {
  /** The ticked document's text; defaults to the checked-in fixture. */
  documentText?: string;
  /** The ticked image's bytes; defaults to the checked-in fixture. */
  imageBytes?: Uint8Array;
  /** Builder env overrides (the configured endpoint in a paid run). */
  env?: Partial<BuilderEnv>;
  /** The fetch a paid run's model calls go through (tests inject). */
  realFetch?: UpstreamFetch;
}

/** What one book-sized probe run came back with (ticket #703). */
export interface BookSizedProbeResult {
  /** `stand-in` unless the paid switch selected the real endpoint. */
  mode: "stand-in" | "real";
  /** The model the handler chose, as sent upstream. */
  model: string | null;
  /** The reply text streamed beside any proposals. */
  replyText: string;
  /** Every usage object the endpoint reported, one per model call. */
  usageReports: unknown[];
  /** Token counts summed across `usageReports` where reported. */
  usageTotals: Record<string, number>;
  /** The number of pieces the ticked document was split into. */
  pieceCount: number;
  /** The generated book-sized document's length in characters. */
  documentChars: number;
}

export interface BookSizedProbeOptions {
  /** The ticked document's text; defaults to a generated book. */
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
  /** The call's position among parallel calls; defaults to the only call. */
  index?: number;
}): unknown[] {
  const callIndex = call.index ?? 0;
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
                    index: callIndex,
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
                tool_calls: [
                  { index: callIndex, function: { arguments: piece } },
                ],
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

/** One `- Label: text` document line's text, or null when absent. */
function labelledLine(documentText: string, label: string): string | null {
  const match = new RegExp(`^- ${label}:\\s*(.+?)\\s*$`, "m").exec(
    documentText,
  );
  if (!match) return null;
  const text = match[1].trim().replace(/^"(.*)"$/, "$1");
  return text.length > 0 ? text : null;
}

/** "harbour-steps.png" as a place name: "Harbour Steps". */
function placeNameOf(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, "")
    .split(/[-_]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The playset stand-in model's chat answer: read the ticked NPC
 * document first, then — with the document's text in the tool result
 * and the ticked image riding the creator's message as image input —
 * propose the NPC the document names and a location for the place
 * the uploaded image's file name shows, the image as its map
 * background. With no image attached no location is proposed, so a
 * probe pass proves the image travelled.
 */
function playsetStandInChatResponse(messages: unknown[]): Response {
  let documentText: string | null = null;
  let sawImage = false;
  let uploadedFilename: string | null = null;
  if (Array.isArray(messages)) {
    for (const message of messages) {
      if (!isRecord(message)) continue;
      if (message.role === "tool" && typeof message.content === "string") {
        try {
          const parsed: unknown = JSON.parse(message.content);
          if (isRecord(parsed) && typeof parsed.text === "string") {
            documentText = parsed.text;
          }
        } catch {
          // Not a JSON tool result; not the document read.
        }
      }
      if (message.role === "user" && Array.isArray(message.content)) {
        for (const part of message.content) {
          if (isRecord(part) && part.type === "image_url") {
            sawImage = true;
          }
        }
      }
      if (message.role === "system" && typeof message.content === "string") {
        const listed = /Uploaded images:\s*\n- ([^\n]+)/.exec(
          message.content,
        );
        const name = listed?.[1]?.trim();
        if (name && name !== "none yet") {
          uploadedFilename = name;
        }
      }
    }
  }
  if (documentText === null) {
    return sseStream([
      ...toolCallChunks({
        id: "call-stand-in-read",
        name: "read_document",
        arguments: JSON.stringify({
          documentId: PLAYSET_DOCUMENT_PATH,
          piece: 0,
        }),
      }),
      usageChunk({ prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 }),
    ]);
  }
  const calls: Array<{
    id: string;
    name: string;
    arguments: string;
    index: number;
  }> = [];
  const npcName = labelledLine(documentText, "Name");
  if (npcName !== null) {
    const voice = labelledLine(documentText, "Voice");
    calls.push({
      id: "call-stand-in-npc",
      name: "propose_playset_item",
      index: 0,
      arguments: JSON.stringify({
        kind: "npc",
        name: npcName,
        ...(voice !== null ? { voice } : {}),
      }),
    });
  }
  if (sawImage && uploadedFilename !== null) {
    calls.push({
      id: "call-stand-in-location",
      name: "propose_playset_item",
      index: calls.length,
      arguments: JSON.stringify({
        kind: "location",
        name: placeNameOf(uploadedFilename),
        mapBackgroundImageFilename: uploadedFilename,
        gmDetails: {
          descriptor:
            "Stone steps down to the water, as the ticked map image shows.",
        },
      }),
    });
  }
  return sseStream([
    textChunk(
      "I read the NPC document and looked at the ticked map image, " +
        "so I proposed an NPC from the document and a location from " +
        "the image.",
    ),
    ...calls.flatMap((call) => toolCallChunks(call)),
    usageChunk({ prompt_tokens: 180, completion_tokens: 90, total_tokens: 270 }),
  ]);
}

/**
 * The book-sized stand-in model's chat answer (ticket #703, retro of
 * #250): reads the ticked book-sized document one piece at a time,
 * asking for the next piece on every call until the builder's call
 * budget (`BUILDER_MAX_MODEL_CALLS`) stops the loop. Each call streams
 * a short status line naming the piece just read and the piece count,
 * so the reply records what was read; the builder appends its own
 * stopped-after-steps note when the budget runs out. The stand-in
 * never claims the whole document was read — it can only name the
 * pieces it has actually seen in tool results.
 */
function bookSizedStandInChatResponse(messages: unknown[]): Response {
  let highestPieceRead = -1;
  let pieceCount = 0;
  if (Array.isArray(messages)) {
    for (const message of messages) {
      if (!isRecord(message) || message.role !== "tool") continue;
      if (typeof message.content !== "string") continue;
      try {
        const parsed: unknown = JSON.parse(message.content);
        if (
          isRecord(parsed) &&
          typeof parsed.piece === "number" &&
          typeof parsed.pieceCount === "number" &&
          typeof parsed.text === "string"
        ) {
          highestPieceRead = Math.max(highestPieceRead, parsed.piece);
          pieceCount = parsed.pieceCount;
        }
      } catch {
        // Not a JSON tool result; not a document piece read.
      }
    }
  }
  const nextPiece = highestPieceRead + 1;
  if (pieceCount > 0 && nextPiece >= pieceCount) {
    // Every piece read: say so plainly, with the count to prove it.
    return sseStream([
      textChunk(
        `I have now read all ${pieceCount} pieces of the document.`,
      ),
      usageChunk({
        prompt_tokens: 200,
        completion_tokens: 30,
        total_tokens: 230,
      }),
    ]);
  }
  const status =
    highestPieceRead < 0
      ? "I will read this document one piece at a time. "
      : `I have read piece ${highestPieceRead} of ${pieceCount}. `;
  return sseStream([
    textChunk(status),
    ...toolCallChunks({
      id: `call-stand-in-read-${nextPiece}`,
      name: "read_document",
      arguments: JSON.stringify({
        documentId: PLAYSET_DOCUMENT_PATH,
        piece: nextPiece,
      }),
    }),
    usageChunk({ prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 }),
  ]);
}

/** What the probe's fake database holds for one target (ruleset or playset). */
interface ProbeTarget {
  kind: BuilderTargetKind;
  documentPath: string;
  documentText: string;
  /** The stand-in model's chat answer for this target. */
  standInChat: (messages: unknown[]) => Response;
  /** Set for a playset target: its row and ticked image. */
  playset?: {
    id: string;
    name: string;
    imagePath: string;
    imageBytes: Uint8Array;
    imageFilename: string;
  };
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
  target: ProbeTarget;
  capture: UsageCapture;
}): UpstreamFetch {
  const { target } = args;
  let savedMessageCount = 0;
  return async (input, init = {}) => {
    const url = urlOf(input);
    const method = (init.method ?? "GET").toUpperCase();
    if (url.includes("/rest/v1/")) {
      if (url.includes("builder_conversations")) {
        return Response.json([
          target.kind === "playset" && target.playset
            ? {
                id: CONVERSATION_ID,
                ruleset_id: null,
                playset_id: target.playset.id,
                owner_id: CREATOR_ID,
              }
            : {
                id: CONVERSATION_ID,
                ruleset_id: RULESET_ID,
                owner_id: CREATOR_ID,
              },
        ]);
      }
      if (url.includes("/playsets?") && target.playset) {
        return Response.json([
          {
            id: target.playset.id,
            name: target.playset.name,
            creator: CREATOR_ID,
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
    // The builder-folder listing the playset summary reads (#383):
    // the one ticked image, by name, for its playset's folder.
    if (url.includes("/storage/v1/object/list/builder-documents")) {
      let prefix: unknown = null;
      if (typeof init.body === "string") {
        try {
          const parsed: unknown = JSON.parse(init.body);
          if (isRecord(parsed)) prefix = parsed.prefix;
        } catch {
          prefix = null;
        }
      }
      if (
        target.playset &&
        prefix ===
          `${CREATOR_ID}/playset-${target.playset.id}`
      ) {
        return Response.json([
          {
            name: target.playset.imageFilename,
            id: "probe-image",
            metadata: { size: target.playset.imageBytes.length },
          },
        ]);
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
      if (path === target.documentPath) {
        return new Response(target.documentText, {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        });
      }
      if (target.playset && path === target.playset.imagePath) {
        return new Response(target.playset.imageBytes, {
          status: 200,
          headers: { "Content-Type": "image/png" },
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
        return captureUsage(target.standInChat(messages), args.capture);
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

/** The builder env both probes run with: the stand-in unless paid. */
function probeEnv(
  paidRun: boolean,
  standInImageModels: string,
  overrides?: Partial<BuilderEnv>,
): BuilderEnv {
  return {
    endpoint: paidRun
      ? (process.env.GM_ASSISTANT_ENDPOINT ?? "")
      : "https://stand-in.test",
    apiKey: paidRun ? (process.env.GM_ASSISTANT_API_KEY ?? "") : "stand-in-key",
    allowedModels: paidRun
      ? (process.env.GM_ASSISTANT_ALLOWED_MODELS ?? "")
      : "",
    imageModels: paidRun
      ? (process.env.GM_ASSISTANT_IMAGE_MODELS ?? "")
      : standInImageModels,
    contextTokens: paidRun
      ? (process.env.GM_ASSISTANT_CONTEXT_TOKENS ?? "")
      : "",
    jwtJwks: testJwks(),
    supabaseUrl: "http://probe-db.test",
    anonKey: "probe-anon-key",
    siteUrl: "http://probe.test",
    ...overrides,
  };
}

/** Throws when a paid run has no configured endpoint to call. */
function requirePaidEndpoint(
  paidRun: boolean,
  overrides?: Partial<BuilderEnv>,
): void {
  if (
    paidRun &&
    !(overrides?.endpoint ?? process.env.GM_ASSISTANT_ENDPOINT ?? "").trim()
  ) {
    throw new Error(
      "probe failed: PAID_RUN is set but GM_ASSISTANT_ENDPOINT is not " +
        "configured, so there is no server endpoint to call",
    );
  }
}

interface ProbeTurnOutcome {
  replyText: string;
  /** Every checked proposal change the handler sent back, in order. */
  proposals: unknown[];
  /** The problem named by every invalid proposal that came back. */
  problems: string[];
}

/**
 * Runs one chat turn through the builder handler in-process and
 * collects its reply text, checked proposals and invalid-proposal
 * problems. Throws with the reason named when the handler refuses.
 */
async function runProbeTurn(args: {
  env: BuilderEnv;
  fetchImpl: UpstreamFetch;
  body: unknown;
  capture: UsageCapture;
}): Promise<ProbeTurnOutcome> {
  const handle = createBuilderHandler(args.env, args.fetchImpl);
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
      body: JSON.stringify(args.body),
    }),
  );
  const text = await response.text();
  if (response.status !== 200) {
    throw new Error(
      `probe failed: the builder handler answered ${response.status} (${text.slice(0, 300)})`,
    );
  }
  await Promise.all(args.capture.drains);
  let replyText = "";
  const proposals: unknown[] = [];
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
    if (event.type === "proposal" && isRecord(event.change)) {
      proposals.push(event.change);
    }
    if (event.type === "invalid-proposal") {
      problems.push(
        typeof event.problem === "string"
          ? event.problem
          : "an invalid proposal",
      );
    }
  }
  return { replyText, proposals, problems };
}

/**
 * Runs one probe turn through the builder handler and returns its
 * checked oracle-table proposal. Throws with the reason named when
 * the handler refuses, or no valid oracle-table proposal comes back.
 */
export async function runBuilderProbe(
  options: BuilderProbeOptions = {},
): Promise<BuilderProbeResult> {
  const paidRun = isPaidRun();
  const documentText =
    options.documentText ??
    readFileSync(
      new URL("./probe-fixtures/ruleset/weather-table.md", import.meta.url),
      "utf8",
    );
  requirePaidEndpoint(paidRun, options.env);
  const capture: UsageCapture = { model: null, reports: [], drains: [] };
  const outcome = await runProbeTurn({
    env: probeEnv(paidRun, "", options.env),
    fetchImpl: makeProbeFetch({
      paidRun,
      realFetch: options.realFetch ?? fetch,
      target: {
        kind: "ruleset",
        documentPath: DOCUMENT_PATH,
        documentText,
        standInChat: standInChatResponse,
      },
      capture,
    }),
    body: {
      conversationId: CONVERSATION_ID,
      message: PROBE_MESSAGE,
      documentIds: [DOCUMENT_PATH],
    },
    capture,
  });
  const proposal = outcome.proposals.find(
    (change): change is RulesetChange =>
      isRecord(change) &&
      change.kind === "oracle-table" &&
      change.operation === "add",
  );
  if (!proposal) {
    throw new Error(
      "probe failed: no valid oracle-table proposal came back" +
        (outcome.problems.length > 0
          ? ` (${outcome.problems.join("; ")})`
          : ""),
    );
  }
  return {
    mode: paidRun ? "real" : "stand-in",
    model: capture.model,
    proposal,
    replyText: outcome.replyText,
    usageReports: capture.reports,
    usageTotals: sumUsage(capture.reports),
  };
}

/**
 * Runs the playset probe: one turn through the builder handler for
 * a playset conversation holding the invented fixture playset, its
 * ticked NPC document read through `read_document` and its ticked
 * map image sent as image input. Returns the checked NPC and
 * location proposals. Throws with the reason named when the handler
 * refuses, or either valid proposal does not come back (the
 * location must name the ticked image as its map background).
 */
export async function runPlaysetProbe(
  options: PlaysetProbeOptions = {},
): Promise<PlaysetProbeResult> {
  const paidRun = isPaidRun();
  const documentText =
    options.documentText ??
    readFileSync(
      new URL("./probe-fixtures/playset/npc.md", import.meta.url),
      "utf8",
    );
  const imageBytes =
    options.imageBytes ??
    new Uint8Array(
      readFileSync(
        new URL(
          `./probe-fixtures/playset/${PLAYSET_IMAGE_FILENAME}`,
          import.meta.url,
        ),
      ),
    );
  requirePaidEndpoint(paidRun, options.env);
  const capture: UsageCapture = { model: null, reports: [], drains: [] };
  const outcome = await runProbeTurn({
    // The stand-in model takes images, so a ticked image may travel
    // to it (#382); a paid run's image models come from the server
    // config, as the handler's own gate requires.
    env: probeEnv(paidRun, "stand-in-model", options.env),
    fetchImpl: makeProbeFetch({
      paidRun,
      realFetch: options.realFetch ?? fetch,
      target: {
        kind: "playset",
        documentPath: PLAYSET_DOCUMENT_PATH,
        documentText,
        standInChat: playsetStandInChatResponse,
        playset: {
          id: PLAYSET_ID,
          name: "Probe Vale",
          imagePath: PLAYSET_IMAGE_PATH,
          imageBytes,
          imageFilename: PLAYSET_IMAGE_FILENAME,
        },
      },
      capture,
    }),
    body: {
      conversationId: CONVERSATION_ID,
      message: PLAYSET_PROBE_MESSAGE,
      targetKind: "playset",
      documentIds: [PLAYSET_DOCUMENT_PATH, PLAYSET_IMAGE_PATH],
    },
    capture,
  });
  const proposals = outcome.proposals.flatMap((change) => {
    const checked = checkPlaysetProposal(change);
    return "proposal" in checked ? [checked.proposal] : [];
  });
  const npcProposal = proposals.find(
    (proposal): proposal is Extract<PlaysetProposal, { kind: "npc" }> =>
      proposal.kind === "npc",
  );
  const locationProposal = proposals.find(
    (
      proposal,
    ): proposal is Extract<PlaysetProposal, { kind: "location" }> =>
      proposal.kind === "location",
  );
  const suffix =
    outcome.problems.length > 0
      ? ` (${outcome.problems.join("; ")})`
      : "";
  if (!npcProposal) {
    throw new Error(
      "probe failed: no valid NPC proposal came back" + suffix,
    );
  }
  if (!locationProposal) {
    throw new Error(
      "probe failed: no valid location proposal came back" + suffix,
    );
  }
  if (
    locationProposal.mapBackgroundImageFilename !== PLAYSET_IMAGE_FILENAME
  ) {
    throw new Error(
      "probe failed: the location proposal does not name the ticked " +
        `image (${PLAYSET_IMAGE_FILENAME}) as its map background` +
        suffix,
    );
  }
  return {
    mode: paidRun ? "real" : "stand-in",
    model: capture.model,
    proposals,
    npcProposal,
    locationProposal,
    replyText: outcome.replyText,
    usageReports: capture.reports,
    usageTotals: sumUsage(capture.reports),
  };
}

/** What the preflight checked and called (#704): host and model, never the key. */
export interface PreflightResult {
  /** The endpoint's host, as printed; never userinfo, path, query or key. */
  host: string;
  /** The model the one minimal call went to. */
  model: string;
}

export interface PreflightOptions {
  /**
   * Settings overrides (tests inject the stand-in's); defaults to the
   * same environment a paid run reads.
   */
  env?: Partial<BuilderEnv>;
  /** The fetch the one model call goes through (tests inject a stand-in). */
  realFetch?: UpstreamFetch;
}

/**
 * The free preflight (#704, retro of #674 and #676): with the same
 * environment a paid run reads, checks the endpoint, key and model
 * settings are present, then makes one minimal call to the model and
 * resolves only when it answers. It never reads or needs `PAID_RUN` —
 * the one tiny call proves a paid run's wiring and rate limit hold, so
 * an approval is asked for only after this passes. Throws naming the
 * missing setting, or the answer that refused the call (a 429 says rate
 * limited), when the preflight fails.
 */
export async function runPreflight(
  options: PreflightOptions = {},
): Promise<PreflightResult> {
  // The same environment assembly a paid run uses (probeEnv's paid
  // branch, overrides last); the preflight reads only its upstream
  // settings and never the paid switch itself.
  const env = probeEnv(true, "", options.env);
  const endpoint = (env.endpoint ?? "").trim();
  const apiKey = (env.apiKey ?? "").trim();
  const allowedModels = env.allowedModels ?? "";
  if (!endpoint) {
    throw new Error(
      "probe preflight failed: GM_ASSISTANT_ENDPOINT is not set",
    );
  }
  if (!apiKey) {
    throw new Error("probe preflight failed: GM_ASSISTANT_API_KEY is not set");
  }
  const model = parseAllowedModels(allowedModels)?.[0];
  if (!model) {
    throw new Error(
      "probe preflight failed: GM_ASSISTANT_ALLOWED_MODELS is not set",
    );
  }
  const host = endpointHostOf(endpoint);
  if (!host) {
    throw new Error(
      "probe preflight failed: GM_ASSISTANT_ENDPOINT is not a valid URL",
    );
  }
  let response: Response;
  try {
    response = await (options.realFetch ?? fetch)(
      `${endpoint.replace(/\/+$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "user", content: "Reply with the single word OK." },
          ],
          max_tokens: 8,
          stream: false,
        }),
      },
    );
  } catch (error) {
    throw new Error(
      `probe preflight failed: the call to ${host} failed (${errorName(error)})`,
    );
  }
  if (response.status === 429) {
    throw new Error(
      `probe preflight failed: rate limited: ${host} answered 429 for model ${model}`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `probe preflight failed: ${host} answered status ${response.status} for model ${model}`,
    );
  }
  return { host, model };
}

/**
 * Runs the book-sized probe (ticket #703, retro of #250): one turn
 * through the builder handler for a playset conversation holding a
 * generated book-sized document (at least 600,000 characters of
 * invented CC0 text, built at run time, never checked in). The
 * stand-in model reads the document one piece at a time; the
 * builder's loop caps the reply at `BUILDER_MAX_MODEL_CALLS` model
 * calls, so a book-sized document cannot be read in one pass. The
 * result carries the reply text and the per-call usage reports so the
 * test can assert what the reply told the user and that the call
 * budget held. Throws with the reason named when the handler refuses.
 */
export async function runBookSizedProbe(
  options: BookSizedProbeOptions = {},
): Promise<BookSizedProbeResult> {
  const paidRun = isPaidRun();
  const documentText = options.documentText ?? generateBookSizedDocument();
  requirePaidEndpoint(paidRun, options.env);
  const capture: UsageCapture = { model: null, reports: [], drains: [] };
  const outcome = await runProbeTurn({
    env: probeEnv(paidRun, "stand-in-model", options.env),
    fetchImpl: makeProbeFetch({
      paidRun,
      realFetch: options.realFetch ?? fetch,
      target: {
        kind: "playset",
        documentPath: PLAYSET_DOCUMENT_PATH,
        documentText,
        standInChat: bookSizedStandInChatResponse,
        playset: {
          id: PLAYSET_ID,
          name: "Probe Vale",
          imagePath: PLAYSET_IMAGE_PATH,
          imageBytes: new Uint8Array(0),
          imageFilename: PLAYSET_IMAGE_FILENAME,
        },
      },
      capture,
    }),
    body: {
      conversationId: CONVERSATION_ID,
      message:
        "Read the ticked document and tell me what it contains. " +
        "Read every piece you can.",
      targetKind: "playset",
      documentIds: [PLAYSET_DOCUMENT_PATH],
    },
    capture,
  });
  // The piece count the document was split into, for the test to
  // compare against what the reply claims was read.
  const pieceCount = Math.ceil(documentText.length / DOCUMENT_PIECE_CHARS);
  return {
    mode: paidRun ? "real" : "stand-in",
    model: capture.model,
    replyText: outcome.replyText,
    usageReports: capture.reports,
    usageTotals: sumUsage(capture.reports),
    pieceCount,
    documentChars: documentText.length,
  };
}

/**
 * One probe result as the command line prints it: the pass line named
 * by its `label`, the model, the reply, the proposal lines the caller
 * adds, and the endpoint's reported token use.
 */
function formatProbeResult(
  label: string,
  result: Pick<
    BuilderProbeResult,
    "model" | "replyText" | "usageReports" | "usageTotals"
  >,
  proposalLines: string[],
): string {
  const lines = [
    `Builder probe (${label}): PASS`,
    `Model: ${result.model ?? "unknown"}`,
    `Reply: ${result.replyText}`,
    ...proposalLines,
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

// The command-line entry: `node supabase/functions/builder/probe.ts
// [--playset] [--preflight]`. Importing the module (the test suite) runs
// nothing.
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
  if (process.argv.includes("--preflight")) {
    runPreflight()
      .then((result) => {
        process.stdout.write(
          `Builder probe preflight: PASS\n` +
            `Endpoint host: ${result.host}\n` +
            `Model: ${result.model}\n`,
        );
      })
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        process.stderr.write(`Builder probe preflight: FAIL ${detail}\n`);
        process.exitCode = 1;
      });
  } else {
    const run = process.argv.includes("--playset")
      ? runPlaysetProbe().then((result) =>
          formatProbeResult(`playset, ${result.mode}`, result, [
            `NPC proposal: ${JSON.stringify(result.npcProposal)}`,
            `Location proposal: ${JSON.stringify(result.locationProposal)}`,
          ]),
        )
      : runBuilderProbe().then((result) =>
          formatProbeResult(result.mode, result, [
            `Proposal: ${JSON.stringify(result.proposal)}`,
          ]),
        );
    run
      .then((text) => {
        process.stdout.write(`${text}\n`);
      })
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        process.stderr.write(`Builder probe: FAIL ${detail}\n`);
        process.exitCode = 1;
      });
  }
}
