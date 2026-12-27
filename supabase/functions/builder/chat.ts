/**
 * The builder chat turn (spec #248, ticket #316): saves the creator's
 * message, builds the ruleset summary server-side (never from the
 * request body), calls the configured OpenAI-compatible endpoint with
 * the creator's chosen model from the server's allowed list, and
 * streams the reply back as server-sent events, saving the reply —
 * including a partial one after a stop or a hang-up — to
 * `builder_messages`. The model is offered the `propose_change` tool
 * (#319): each of its calls is checked against the ruleset before it
 * is shown, saved on its own message row as pending (or invalid, with
 * the problem) and sent to the client as a proposal event (or an
 * invalid-proposal one). A playset target (#378) runs the same loop
 * with the `propose_playset_item` tool instead, each call checked
 * against the shared playset proposal shape. A reply the creator stops
 * partway keeps its text; tool calls gathered by then are dropped
 * unchecked.
 *
 * Document reading (#326): the ids ticked for this request travel
 * with it (never saved on the conversation, decision #328) and bound
 * the `read_document` tool. When the model calls it the server runs
 * the piece read itself and sends the result back, looping up to 8
 * model calls per reply; a reply needing a ninth stops with a note
 * asking the creator to continue. Proposals gathered along the way
 * are saved with the finished reply's text, as a one-call reply's
 * always were.
 *
 * Security: the conversation lookup and the creator check run first,
 * every read and write carries the caller's JWT (so the row-level
 * security rules stay the only gate on the data), the API key is only
 * ever sent upstream, and errors carry only a generic message plus a
 * correlation ID. A caller who is not the target's creator -- the
 * ruleset's creator, or a playset's creator for a playset target
 * (#487) -- sees the same answer as for a conversation that does not
 * exist, as does a request naming the wrong target kind.
 */
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import { playsetSystemPrompt, systemPrompt } from "./env.ts";
import { errorName, errorResponse, corsHeaders } from "../_shared/ai/http.ts";
import { logServerError } from "../_shared/ai/log.ts";
import {
  mintReference,
  UUID_PATTERN,
  type VerifiedCaller,
} from "../_shared/ai/caller.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import {
  fetchUpstreamChatCompletion,
  fetchUpstreamModels,
  type UpstreamChatMessage,
} from "../_shared/ai/upstream.ts";
import {
  sseChunk,
  sseEvent,
  upstreamChatDeltaContent,
  upstreamChatDeltaToolCalls,
  type UpstreamToolCallDelta,
} from "../_shared/ai/streaming.ts";
import {
  PROPOSE_CHANGE_TOOL,
  PROPOSE_PLAYSET_ITEM_TOOL,
  assembleToolCalls,
  checkPlaysetProposalArguments,
  checkProposalArguments,
  type AssembledToolCall,
} from "./proposals.ts";
import {
  READ_DOCUMENT_TOOL,
  loadTickedImageDataUrls,
  readDocumentPiece,
  type TickedImageLoadResult,
} from "./documents.ts";
import {
  readCreatorPlayset,
  readCreatorRuleset,
  readPlaysetItemNames,
} from "./security.ts";
import {
  buildPlaysetSummary,
  buildRulesetSummary,
  trimHistoryToContextLimit,
  type ChatHistoryMessage,
} from "./summary.ts";
import {
  BUILDER_CHAT_PATH,
  BUILDER_MAX_MODEL_CALLS,
  BUILDER_STOPPED_AFTER_STEPS_MESSAGE,
  PROPOSE_CHANGE_TOOL_NAME,
  PROPOSE_PLAYSET_ITEM_TOOL_NAME,
  READ_DOCUMENT_TOOL_NAME,
  approximateTokensForChars,
  isBuilderTargetKind,
  isImageDocumentId,
  playsetDocumentFolder,
  type BuilderSavedProposal,
  type BuilderStreamEvent,
  type BuilderTargetKind,
} from "./protocol.ts";
import type { BuilderHandlerOptions } from "./handlerOptions.ts";

const DEFAULT_HEARTBEAT_MS = 3000;

/**
 * The content of a proposal's message row when the reply carried no
 * text: the table requires non-blank content, and the row must exist
 * for the proposal's state to be saved and applied (#330).
 */
const EMPTY_REPLY_PROPOSAL_CONTENT = "A change was proposed.";

interface ConversationLookup {
  id: string;
  /** The ruleset this conversation belongs to; null for a playset. */
  rulesetId: string | null;
  /** The playset this conversation belongs to; null for a ruleset. */
  playsetId: string | null;
}

/**
 * A saved target id as the builder reads it: null for no target (a
 * null or missing column), the id for a non-blank string, and
 * undefined for anything else, which no row of ours holds.
 */
function normaliseTargetId(value: unknown): string | null | undefined {
  return value === null || value === undefined
    ? null
    : typeof value === "string" && value
      ? value
      : undefined;
}

async function lookupConversation(
  env: BuilderEnv,
  callerToken: string,
  conversationId: string,
  fetchImpl: UpstreamFetch,
): Promise<ConversationLookup | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `builder_conversations?id=eq.${encodeURIComponent(conversationId)}&select=id,ruleset_id,playset_id`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  const row = rows[0] as {
    id?: unknown;
    ruleset_id?: unknown;
    playset_id?: unknown;
  };
  if (typeof row.id !== "string") {
    return null;
  }
  const rulesetId = normaliseTargetId(row.ruleset_id);
  const playsetId = normaliseTargetId(row.playset_id);
  if (rulesetId === undefined || playsetId === undefined) {
    return null;
  }
  return { id: row.id, rulesetId, playsetId };
}

async function readHistory(
  env: BuilderEnv,
  callerToken: string,
  conversationId: string,
  fetchImpl: UpstreamFetch,
): Promise<ChatHistoryMessage[] | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `builder_messages?conversation_id=eq.${encodeURIComponent(conversationId)}&select=role,content&order=created_at.desc,id.desc&limit=100`,
    fetchImpl,
  );
  if (status !== 200) return null;
  const history: ChatHistoryMessage[] = [];
  // Newest 100 come back newest first; the model wants oldest first.
  for (const row of [...rows].reverse()) {
    if (
      (row.role === "user" || row.role === "assistant") &&
      typeof row.content === "string"
    ) {
      // One reply carrying several proposals is saved once per
      // proposal, each row with the reply's text (#319): consecutive
      // identical assistant rows are that one reply, so the model
      // reads its text once, not once per proposal.
      const previous = history[history.length - 1];
      if (
        row.role === "assistant" &&
        previous?.role === "assistant" &&
        previous.content === row.content
      ) {
        continue;
      }
      history.push({ role: row.role, content: row.content });
    }
  }
  return history;
}

/**
 * The creator's saved builder model pick (one per user, decision #307):
 * used when the request names no model. A pick saved naming a
 * different target than this conversation's (#487) is not this
 * conversation's pick and reads as none; a pick naming no target
 * reads for any target, as picks saved before targets existed did.
 * A failed read reads as no pick; the allowed-list check on the
 * chosen model still runs either way, so a stale pick outside the
 * list is refused, never sent.
 */
async function readSavedModel(
  env: BuilderEnv,
  callerToken: string,
  userId: string,
  target: { rulesetId: string | null; playsetId: string | null },
  fetchImpl: UpstreamFetch,
): Promise<string | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `builder_settings?user_id=eq.${encodeURIComponent(userId)}&select=model,ruleset_id,playset_id`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  const row = rows[0] as {
    model?: unknown;
    ruleset_id?: unknown;
    playset_id?: unknown;
  };
  const namedRuleset = normaliseTargetId(row.ruleset_id);
  const namedPlayset = normaliseTargetId(row.playset_id);
  if (namedRuleset === undefined || namedPlayset === undefined) return null;
  if (
    (namedRuleset !== null && namedRuleset !== target.rulesetId) ||
    (namedPlayset !== null && namedPlayset !== target.playsetId)
  ) {
    return null;
  }
  const model = row.model;
  return typeof model === "string" && model.trim() ? model.trim() : null;
}

/**
 * Saves one message and returns its row id (null when the save failed
 * or returned none). A proposal rides along only on an assistant row,
 * as the saved proposal beside its pending/invalid state.
 */
async function saveMessage(
  env: BuilderEnv,
  callerToken: string,
  conversationId: string,
  role: "user" | "assistant",
  content: string,
  stoppedPartway: boolean,
  fetchImpl: UpstreamFetch,
  proposal?: {
    saved: BuilderSavedProposal;
    state: "pending" | "invalid";
  },
): Promise<string | null> {
  const body: Record<string, unknown> = {
    conversation_id: conversationId,
    role,
    content,
    stopped_partway: stoppedPartway,
  };
  if (proposal && role === "assistant") {
    body.proposal = proposal.saved;
    body.proposal_state = proposal.state;
  }
  const { status, rows } = await postgrest(
    env,
    callerToken,
    "builder_messages?select=id",
    fetchImpl,
    {
      method: "POST",
      prefer: "return=representation",
      body,
    },
  );
  if (status !== 200 && status !== 201) return null;
  const id = rows[0]?.id;
  return typeof id === "string" && id ? id : null;
}

interface ChatRequestBody {
  conversationId: string;
  message: string;
  /**
   * The target kind the request names (#487), or null to read it from
   * the conversation itself. A named kind that does not match the
   * conversation's target is refused like a missing conversation.
   */
  targetKind: BuilderTargetKind | null;
  /** The model the request chose, or null to use the saved pick. */
  model: string | null;
  /**
   * The document ids ticked for this request alone (#326, decision
   * #328): they bound what `read_document` may read and are never
   * saved on the conversation.
   */
  documentIds: string[];
}

function parseChatBody(body: unknown): ChatRequestBody | null {
  if (!body || typeof body !== "object") return null;
  const { conversationId, message, targetKind, model, documentIds } =
    body as Record<string, unknown>;
  if (typeof conversationId !== "string" || !UUID_PATTERN.test(conversationId)) {
    return null;
  }
  if (targetKind !== undefined && !isBuilderTargetKind(targetKind)) {
    return null;
  }
  if (typeof message !== "string") return null;
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 20000) return null;
  if (model !== undefined) {
    if (typeof model !== "string" || !model.trim() || model.trim().length > 512) {
      return null;
    }
  }
  const ticked: string[] = [];
  if (documentIds !== undefined) {
    if (!Array.isArray(documentIds) || documentIds.length > 50) return null;
    for (const id of documentIds) {
      if (typeof id !== "string" || !id.trim() || id.trim().length > 1024) {
        return null;
      }
      const trimmedId = id.trim();
      if (!ticked.includes(trimmedId)) ticked.push(trimmedId);
    }
  }
  return {
    conversationId,
    message: trimmed,
    targetKind: isBuilderTargetKind(targetKind) ? targetKind : null,
    model: typeof model === "string" ? model.trim() : null,
    documentIds: ticked,
  };
}

export async function handleChat(
  req: Request,
  env: BuilderEnv,
  caller: VerifiedCaller,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  options?: BuilderHandlerOptions,
): Promise<Response> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await req.text());
  } catch {
    parsed = null;
  }
  const chat = parseChatBody(parsed);
  if (!chat) {
    return errorResponse(
      req,
      env,
      400,
      "INVALID_REQUEST",
      "That request was not valid.",
      mintReference(),
    );
  }
  // The conversation lookup runs with the caller's JWT and the creator
  // check names the caller against its target's row -- its ruleset, or
  // its playset for a playset conversation (#487) -- so anyone who is
  // not that target's creator sees nothing and gets the same answer as
  // for a conversation that does not exist, as does a request naming
  // the wrong target kind. Only after that gate does the not-set-up
  // answer come back.
  const conversation = await lookupConversation(
    env,
    callerToken,
    chat.conversationId,
    fetchImpl,
  );
  const conversationTargetKind: BuilderTargetKind | null = conversation
    ? conversation.rulesetId && !conversation.playsetId
      ? "ruleset"
      : conversation.playsetId && !conversation.rulesetId
        ? "playset"
        : null
    : null;
  const kindMatches =
    chat.targetKind === null || chat.targetKind === conversationTargetKind;
  const ruleset =
    conversation && kindMatches && conversationTargetKind === "ruleset"
      ? await readCreatorRuleset(
          env,
          callerToken,
          caller.sub,
          conversation.rulesetId as string,
          fetchImpl,
        )
      : null;
  const playset =
    conversation && kindMatches && conversationTargetKind === "playset"
      ? await readCreatorPlayset(
          env,
          callerToken,
          caller.sub,
          conversation.playsetId as string,
          fetchImpl,
        )
      : null;
  const target = ruleset
    ? ({ kind: "ruleset", row: ruleset } as const)
    : playset
      ? ({ kind: "playset", row: playset } as const)
      : null;
  if (!conversation || !target) {
    return errorResponse(
      req,
      env,
      404,
      "CONVERSATION_NOT_FOUND",
      "That conversation was not found.",
      mintReference(),
    );
  }
  if (!env.endpoint.trim()) {
    return errorResponse(
      req,
      env,
      503,
      "NOT_SET_UP",
      "The builder is not set up on this server.",
      mintReference(),
    );
  }

  // The chosen model — the request's, else the creator's saved pick —
  // must be on the server's allowed list (the upstream models the
  // shared call returns are already filtered by it). A model outside
  // the list is refused before anything is saved or sent upstream;
  // with no choice at all, the first allowed model is used.
  const modelsResult = await fetchUpstreamModels(env, fetchImpl);
  if (!modelsResult.ok) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, modelsResult.detail);
  }
  const requestedModel =
    chat.model ??
    (await readSavedModel(
      env,
      callerToken,
      caller.sub,
      { rulesetId: conversation.rulesetId, playsetId: conversation.playsetId },
      fetchImpl,
    ));
  const chosenModel = requestedModel
    ? modelsResult.models.find((model) => model.id === requestedModel)
    : modelsResult.models[0];
  if (requestedModel && !chosenModel) {
    return errorResponse(
      req,
      env,
      400,
      "MODEL_NOT_ALLOWED",
      "That model is not available.",
      mintReference(),
    );
  }
  if (!chosenModel) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, "no usable model");
  }

  // Ticked images (#382): they travel with this message as image
  // input, but only a model the server config marks as taking images
  // may receive them. With a text-only model the turn is refused
  // before anything is saved, read from storage or sent upstream,
  // asking the creator to pick a model that can see images.
  const tickedImageIds = chat.documentIds.filter(isImageDocumentId);
  if (tickedImageIds.length > 0 && !chosenModel.supportsImages) {
    return errorResponse(
      req,
      env,
      400,
      "IMAGE_MODEL_REQUIRED",
      "Pick a model that can see images.",
      mintReference(),
    );
  }

  const history = await readHistory(env, callerToken, conversation.id, fetchImpl);
  if (!history) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, "history read failed");
  }

  // The summary is built here, on the server, from the creator-checked
  // target row: names and ids plus every setting, never the full
  // content (decision #309). The request body carries no context text:
  // parseChatBody drops every other field, so anything context-like
  // the browser sends never reaches the model. A playset target's
  // summary lists its location, NPC and lore names, random table
  // names and plot step titles (#378, #393), read here with the
  // caller's JWT; a failed read refuses the turn rather than
  // summarizing a playset the server could not read.
  let instruction: string;
  let summary: string;
  if (target.kind === "ruleset") {
    instruction = systemPrompt(target.row.name);
    summary = buildRulesetSummary(target.row);
  } else {
    instruction = playsetSystemPrompt(target.row.name);
    const playsetItems = await readPlaysetItemNames(
      env,
      callerToken,
      target.row.id,
      fetchImpl,
      caller.sub,
    );
    if (!playsetItems) {
      const ref = mintReference();
      return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, "playset items read failed");
    }
    summary = buildPlaysetSummary(target.row, playsetItems);
  }
  // The ticked documents (#326, #378): named by id here so the model
  // can address its read_document calls, but their text never enters
  // the prompt — pieces arrive only as tool results, bounded to these
  // ids, for either target. A ticked image is not a document a piece
  // can be read from (#382), so it is neither listed nor served as one;
  // instead the ticked images themselves are loaded from storage (the
  // caller's own folder for this target, with the caller's JWT) and
  // ride this message as image input below. An image that cannot be
  // read as the caller's own refuses the turn before anything is saved
  // or sent upstream, answered as a 4xx naming the problem (#682):
  // the ticked images are the creator's to fix, never an upstream
  // failure.
  const readableDocumentIds = chat.documentIds.filter(
    (documentId) => !isImageDocumentId(documentId),
  );
  const documentFolder =
    target.kind === "ruleset"
      ? target.row.id
      : playsetDocumentFolder(target.row.id);
  const tickedImageResult: TickedImageLoadResult =
    tickedImageIds.length > 0
      ? await loadTickedImageDataUrls(
          {
            env,
            callerToken,
            fetchImpl,
            userId: caller.sub,
            documentFolder,
          },
          tickedImageIds,
        )
      : { ok: true, urls: [] };
  if (!tickedImageResult.ok) {
    const ref = mintReference();
    return errorResponse(
      req,
      env,
      422,
      "INVALID_IMAGES",
      tickedImageResult.message,
      ref,
      `ticked image refused: ${tickedImageResult.reason}`,
    );
  }
  const tickedImageDataUrls = tickedImageResult.urls;
  const documentsPrompt =
    readableDocumentIds.length > 0
      ? `Documents the creator ticked for this conversation: ${readableDocumentIds.join(", ")}. ` +
        `Read them with the read_document tool, one piece at a time, ` +
        `using these ids exactly.`
      : null;
  const reservedTokens =
    approximateTokensForChars(instruction.length) +
    approximateTokensForChars(summary.length) +
    approximateTokensForChars(documentsPrompt?.length ?? 0) +
    approximateTokensForChars(chat.message.length);
  const trimmedHistory = trimHistoryToContextLimit(
    history,
    chosenModel.contextTokens,
    reservedTokens,
  );

  const userSaved = await saveMessage(
    env,
    callerToken,
    conversation.id,
    "user",
    chat.message,
    false,
    fetchImpl,
  );
  if (!userSaved) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, "user message save failed");
  }

  const outgoing: UpstreamChatMessage[] = [
    { role: "system", content: instruction },
    { role: "system", content: summary },
    ...(documentsPrompt
      ? [{ role: "system", content: documentsPrompt }]
      : []),
    ...trimmedHistory.map((turn) => ({ role: turn.role, content: turn.content })),
    // The creator's message (#382): plain text unless ticked images
    // ride it, when it carries the words and its images as parts.
    {
      role: "user",
      content:
        tickedImageDataUrls.length > 0
          ? [
              { type: "text" as const, text: chat.message },
              ...tickedImageDataUrls.map((url) => ({
                type: "image_url" as const,
                image_url: { url },
              })),
            ]
          : chat.message,
    },
  ];
  // Either target offers document reading; the proposal tool is the
  // target's own (#378): a ruleset target offers `propose_change`
  // only, a playset target `propose_playset_item` only.
  const offeredTools = ruleset
    ? [PROPOSE_CHANGE_TOOL, READ_DOCUMENT_TOOL]
    : [PROPOSE_PLAYSET_ITEM_TOOL, READ_DOCUMENT_TOOL];
  const upstreamAbort = new AbortController();
  const onClientAbort = (): void => upstreamAbort.abort();
  if (req.signal.aborted) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, "client gone before upstream start");
  }
  req.signal.addEventListener("abort", onClientAbort, { once: true });

  let upstream: Response;
  try {
    upstream = await fetchUpstreamChatCompletion(env, fetchImpl, {
      model: chosenModel.id,
      messages: outgoing,
      signal: upstreamAbort.signal,
      tools: offeredTools,
    });
  } catch (error) {
    req.signal.removeEventListener("abort", onClientAbort);
    // The client is gone or the network failed: report the generic
    // failure (nothing arrived yet, so there is no partial to keep).
    const ref = mintReference();
    return errorResponse(
      req,
      env,
      502,
      "UPSTREAM_ERROR",
      "The builder request failed.",
      ref,
      `upstream chat failed (${errorName(error)})`,
    );
  }
  if (!upstream.ok || !upstream.body) {
    req.signal.removeEventListener("abort", onClientAbort);
    upstreamAbort.abort();
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, `upstream chat status ${upstream.status}`);
  }

  const headers = corsHeaders(req, env);
  headers.set("Content-Type", "text/event-stream");
  headers.set("Cache-Control", "no-cache");
  headers.set("Connection", "keep-alive");

  let settled = false;
  // Set when the stream's proposals were each saved on their own row
  // as it ended (#319); the text-only finish below must not then save
  // the same reply again.
  let proposalsHandled = false;
  const finish = (reply: string, stopped: boolean): Promise<void> => {
    if (settled) return Promise.resolve();
    settled = true;
    req.signal.removeEventListener("abort", onClientAbort);
    if (proposalsHandled) return Promise.resolve();
    // An empty reply carries nothing to keep (and the table requires
    // non-blank content), so only non-empty replies are stored.
    if (!reply) return Promise.resolve();
    return saveMessage(
      env,
      callerToken,
      conversation.id,
      "assistant",
      reply,
      stopped,
      fetchImpl,
    ).then(
      (saved) => {
        if (!saved) {
          // No conversation id here: the log line carries only the
          // reference, code, route and fixed text.
          logServerError("REPLY_SAVE_FAILED", "builder reply save failed", {
            route: `${req.method} ${BUILDER_CHAT_PATH}`,
          });
        }
      },
      () => undefined,
    );
  };

  const rawHeartbeat = options?.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const heartbeatMs =
    Number.isFinite(rawHeartbeat) && rawHeartbeat > 0
      ? rawHeartbeat
      : DEFAULT_HEARTBEAT_MS;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stopHeartbeat = (): void => {
    if (heartbeat !== undefined) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
  };
  // Assigned when the stream starts; lets `cancel()` unblock a parked
  // `reader.read()` even where aborting the upstream fetch is not enough.
  let cancelReader: (() => void) | undefined;
  // The caller is gone: their request aborted, the response stream
  // was cancelled, or an enqueue to them failed. Declared here, not
  // inside `start()`, so `cancel()` can set it too — an abort-driven
  // stream error is then read as this hang-up, never logged (#599).
  let clientGone = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      // The current model call's reader, replaced each loop step
      // (#326); `cancel()` unblocks whichever read is parked.
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      cancelReader = (): void => {
        reader?.cancel().catch(() => undefined);
      };
      let reply = "";
      let loopFailed = false;
      // Why the model loop failed, for the log line the error
      // event's reference points at (#591, #599).
      let loopFailureDetail = "";
      // Proposal calls gathered step by step along the way,
      // saved with the finished reply's text once the loop ends.
      const pendingProposalCalls: AssembledToolCall[] = [];
      const documentCache = new Map<string, string[] | null>();
      // The runtime only learns that the browser hung up when the function
      // next writes, so a stalled upstream would leave this stream parked in
      // `reader.read()` forever. Heartbeat comments force a write every few
      // seconds: after a hang-up the write fails (or the runtime cancels the
      // stream), `cancel()` aborts the upstream, and the partial reply is
      // saved as stopped.
      const onAbort = (): void => {
        clientGone = true;
        upstreamAbort.abort();
        stopHeartbeat();
        cancelReader?.();
      };
      req.signal.addEventListener("abort", onAbort, { once: true });
      heartbeat = setInterval(() => {
        if (clientGone) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          onAbort();
        }
      }, heartbeatMs);
      // Test runners (Node) hold the process for active intervals; the
      // Edge Runtime has no `unref`, so this is a no-op there.
      (heartbeat as unknown as { unref?: () => void }).unref?.();
      const enqueue = (text: string): void => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // eslint-disable-next-line no-restricted-syntax -- a failed enqueue is a hang-up: the response stream is already cancelled or closed
          clientGone = true;
        }
      };
      try {
        // The tool loop (#326): stream one model call (the first was
        // fetched before this stream opened, so its failure still
        // answers a clean 502), run its read_document calls here,
        // send the results back and call again — at most
        // BUILDER_MAX_MODEL_CALLS calls per reply.
        let currentUpstream: Response | null = upstream;
        let finishedNaturally = false;
        for (
          let step = 1;
          step <= BUILDER_MAX_MODEL_CALLS && currentUpstream;
          step += 1
        ) {
          const stepReader = currentUpstream.body!.getReader();
          reader = stepReader;
          const decoder = new TextDecoder();
          let buffer = "";
          let stepText = "";
          const toolCallPieces: UpstreamToolCallDelta[] = [];
          for (;;) {
            const { done, value } = await stepReader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              const content = upstreamChatDeltaContent(line);
              if (content) {
                reply += content;
                stepText += content;
                if (!clientGone) enqueue(sseChunk(content));
              }
              // Tool-call pieces are gathered, not streamed: a call
              // can only be run or checked once every piece arrived.
              for (const piece of upstreamChatDeltaToolCalls(line)) {
                toolCallPieces.push(piece);
              }
            }
            if (clientGone) break;
          }
          buffer += decoder.decode();
          if (clientGone || req.signal.aborted) break;

          const calls = assembleToolCalls(toolCallPieces);
          for (const call of calls) {
            if (
              (call.name === PROPOSE_CHANGE_TOOL_NAME && ruleset) ||
              (call.name === PROPOSE_PLAYSET_ITEM_TOOL_NAME && playset)
            ) {
              pendingProposalCalls.push(call);
            }
          }
          const readCalls = calls.filter(
            (call) => call.name === READ_DOCUMENT_TOOL_NAME,
          );
          if (readCalls.length === 0) {
            finishedNaturally = true;
            break;
          }
          if (step === BUILDER_MAX_MODEL_CALLS) {
            // A ninth call would be needed to use these reads: stop
            // with the note, streamed and saved with the reply.
            const notePrefix = reply.trim() ? "\n\n" : "";
            reply += notePrefix + BUILDER_STOPPED_AFTER_STEPS_MESSAGE;
            if (!clientGone) {
              enqueue(sseChunk(notePrefix + BUILDER_STOPPED_AFTER_STEPS_MESSAGE));
            }
            finishedNaturally = true;
            break;
          }

          // Send this step back: the assistant's calls, then one
          // tool result per call — a piece for read_document, an
          // acknowledgement for a proposal recorded along the way or
          // an unknown tool, so the conversation stays well-formed.
          const callIdOf = (call: AssembledToolCall): string =>
            call.id ?? `call-${step}-${call.index}`;
          outgoing.push({
            role: "assistant",
            content: stepText,
            tool_calls: calls.map((call) => ({
              id: callIdOf(call),
              type: "function" as const,
              function: { name: call.name, arguments: call.arguments },
            })),
          });
          for (const call of calls) {
            let resultText: string;
            if (call.name === READ_DOCUMENT_TOOL_NAME) {
              resultText = await readDocumentPiece(
                {
                  env,
                  callerToken,
                  fetchImpl,
                  userId: caller.sub,
                  documentFolder,
                  documentIds: readableDocumentIds,
                  cache: documentCache,
                  signal: upstreamAbort.signal,
                },
                call.arguments,
              );
            } else if (
              (call.name === PROPOSE_CHANGE_TOOL_NAME && ruleset) ||
              (call.name === PROPOSE_PLAYSET_ITEM_TOOL_NAME && playset)
            ) {
              resultText = JSON.stringify({
                proposal:
                  "Recorded for the creator to apply or dismiss.",
              });
            } else {
              resultText = JSON.stringify({ error: "Unknown tool." });
            }
            outgoing.push({
              role: "tool",
              content: resultText,
              tool_call_id: callIdOf(call),
            });
            if (clientGone || req.signal.aborted) break;
          }
          if (clientGone || req.signal.aborted) break;

          let nextUpstream: Response;
          try {
            nextUpstream = await fetchUpstreamChatCompletion(env, fetchImpl, {
              model: chosenModel.id,
              messages: outgoing,
              signal: upstreamAbort.signal,
              tools: offeredTools,
            });
          } catch (error) {
            loopFailed = true;
            loopFailureDetail = `upstream chat failed (${errorName(error)})`;
            break;
          }
          if (!nextUpstream.ok || !nextUpstream.body) {
            loopFailed = true;
            loopFailureDetail = `upstream chat status ${nextUpstream.status}`;
            break;
          }
          currentUpstream = nextUpstream;
        }
        // The loop finished naturally (a reply with no reads left,
        // or the step-limit note): check each proposal call gathered
        // along the way — a ruleset change against the ruleset, a
        // playset item against the shared shape (#378) — save it on
        // its own message row and send its event, in tool-call order
        // after the streamed text. A stopped or dropped reply never
        // reaches here with a client still attached, so its
        // half-gathered calls are dropped and only the partial text
        // is kept (below).
        if (
          finishedNaturally &&
          !clientGone &&
          !req.signal.aborted &&
          (ruleset || playset)
        ) {
          const proposalContent = reply.trim()
            ? reply
            : EMPTY_REPLY_PROPOSAL_CONTENT;
          for (const call of pendingProposalCalls) {
            proposalsHandled = true;
            const checked = ruleset
              ? checkProposalArguments(
                  call.arguments,
                  ruleset.content,
                  ruleset.settings,
                )
              : checkPlaysetProposalArguments(call.arguments);
            const savedProposal: BuilderSavedProposal =
              checked.state === "pending"
                ? { change: checked.change }
                : { change: checked.change, problem: checked.problem };
            let messageId: string | null = null;
            try {
              messageId = await saveMessage(
                env,
                callerToken,
                conversation.id,
                "assistant",
                proposalContent,
                false,
                fetchImpl,
                { saved: savedProposal, state: checked.state },
              );
            } catch {
              messageId = null;
            }
            if (!messageId) {
              // The event still goes out (with no message to apply
              // from); the log line carries only the code, route and
              // fixed text.
              logServerError(
                "REPLY_SAVE_FAILED",
                "builder proposal save failed",
                { route: `${req.method} ${BUILDER_CHAT_PATH}` },
              );
            }
            const event: BuilderStreamEvent =
              checked.state === "pending"
                ? {
                    type: "proposal",
                    messageId,
                    change: checked.change,
                  }
                : {
                    type: "invalid-proposal",
                    messageId,
                    change: checked.change,
                    problem: checked.problem,
                  };
            enqueue(sseEvent(event));
          }
        }
      } catch (error) {
        // Only the caller's hang-up may count as clientGone: their
        // abort, a cancelled response stream, or a failed enqueue to
        // them. Any other error in the
        // loop body (a connection reset while reading a 200 streaming
        // body, on the first or a follow-up call) is an upstream
        // failure for the finally below to log and show, exactly as a
        // failed follow-up call is (#591) — ending silently here gave
        // the creator no reply, no failure and no reference (#599).
        if (clientGone || req.signal.aborted) {
          clientGone = true;
        } else {
          loopFailed = true;
          loopFailureDetail = `upstream stream failed (${errorName(error)})`;
        }
      } finally {
        stopHeartbeat();
        cancelReader = undefined;
        req.signal.removeEventListener("abort", onAbort);
        // A failed model call or broken model stream (#591, #599):
        // the stream already opened with 200, so no status can carry
        // this failure — send it as an error event with the logged
        // reference, as a first-call failure reaches the creator (a
        // clean [DONE] alone gave no reply, no failure and no
        // reference). A caller who hung up is not logged: their abort
        // is what failed the call.
        if (loopFailed && !clientGone && !req.signal.aborted) {
          const ref = mintReference();
          logServerError("UPSTREAM_ERROR", loopFailureDetail, {
            status: 502,
            route: `${req.method} ${BUILDER_CHAT_PATH}`,
            ref,
          });
          const event: BuilderStreamEvent = {
            type: "error",
            code: "UPSTREAM_ERROR",
            ref,
          };
          enqueue(sseEvent(event));
        }
        try {
          if (!clientGone) enqueue("data: [DONE]\n\n");
          controller.close();
        } catch {
          // eslint-disable-next-line no-restricted-syntax -- a close that throws means the caller already hung up and the stream is gone
          clientGone = true;
        }
        await finish(reply, clientGone || req.signal.aborted || loopFailed);
      }
    },
    cancel() {
      // Fires when the runtime drops the response stream (browser hang-up
      // noticed on a heartbeat write). Abort the upstream so the stand-in
      // (and the live test) observes the hang-up and the partial reply is
      // kept. Record the hang-up first: aborting the upstream errors the
      // model stream, and the parked read's AbortError must count as the
      // caller leaving, not as an upstream failure to log (#599).
      clientGone = true;
      stopHeartbeat();
      upstreamAbort.abort();
      cancelReader?.();
    },
  });

  return new Response(stream, { headers });
}
