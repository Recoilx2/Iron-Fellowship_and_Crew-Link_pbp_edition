/**
 * The chat turn (spec #10, tickets #129, #132): saves the GM's message,
 * builds the context from the GM's saved references (never from the
 * request body), calls the configured OpenAI-compatible endpoint and
 * streams the reply back as server-sent events, saving the reply —
 * including a partial one after a stop or a hang-up — to
 * `assistant_messages`. Split out of `handler.ts` (ticket #151).
 *
 * Security: every read and write carries the caller's JWT; the API key is
 * only ever sent upstream; errors carry only a generic message plus a
 * correlation ID. Images the GM dropped are read back with their own JWT
 * and go to the vision model they picked, never to a model the server does
 * not mark as taking images (#414).
 */
import {
  ASSISTANT_IMAGES_BUCKET,
  GM_ASSISTANT_CHAT_PATH,
  GM_ASSISTANT_MAX_MODEL_CALLS,
  GM_ASSISTANT_MAX_MESSAGE_IMAGES,
  GM_ASSISTANT_PICK_VISION_MODEL_MESSAGE,
  GM_ASSISTANT_STOPPED_AFTER_STEPS_MESSAGE,
  OUTLINE_PROPOSAL_BEGIN,
  OUTLINE_PROPOSAL_END,
  DRAFT_CHANNEL_POST_TOOL_NAME,
  PROPOSE_CAMPAIGN_ITEM_TOOL_NAME,
  imageOnlyMessageNote,
  type AssistantRequestMode,
  type GmAssistantProposalEvent,
} from "./protocol.ts";
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { systemPrompt } from "./env.ts";
import { errorName, errorResponse, corsHeaders } from "../_shared/ai/http.ts";
import { logServerError } from "../_shared/ai/log.ts";
import {
  mintReference,
  UUID_PATTERN,
  type VerifiedCaller,
} from "../_shared/ai/caller.ts";
import { campaignRulesetName } from "./security.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import {
  fetchUpstreamChatCompletion,
  fetchUpstreamModels,
  modelAllowed,
  modelTakesImages,
  modelTakesTools,
  type UpstreamChatContentPart,
  type UpstreamChatMessage,
} from "../_shared/ai/upstream.ts";
import { sseChunk, sseEvent } from "../_shared/ai/streaming.ts";
import { runToolLoop } from "../_shared/ai/toolLoop.ts";
import type { AssembledToolCall } from "../_shared/ai/toolLoop.ts";
import { gmReadLoopTools, gmReadToolDefinitions } from "./readTools.ts";
import {
  DRAFT_CHANNEL_POST_TOOL,
  PROPOSE_CAMPAIGN_ITEM_TOOL,
  checkPostDraftCall,
  checkProposalCall,
  draftChannelPostLoopTool,
  insertProposal,
  proposeCampaignItemLoopTool,
  proposedChangesLine,
  readCampaignWorldId,
} from "./proposalTools.ts";
import { markAutoProposal, readApprovalMode } from "./autoMark.ts";
import {
  buildAssistantContext,
  readSavedContext,
  type BuiltAssistantContext,
} from "./context.ts";
import type { GmAssistantHandlerOptions } from "./handlerOptions.ts";
import { loadStoredImageDataUrls } from "../_shared/ai/storedFiles.ts";

const DEFAULT_HEARTBEAT_MS = 3000;

interface ConversationLookup {
  id: string;
  campaignId: string;
}

async function lookupConversation(
  env: GmAssistantEnv,
  callerToken: string,
  conversationId: string,
  fetchImpl: UpstreamFetch,
): Promise<ConversationLookup | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `assistant_conversations?id=eq.${encodeURIComponent(conversationId)}&select=id,campaign_id`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  const row = rows[0] as { id?: unknown; campaign_id?: unknown };
  if (typeof row.id !== "string" || typeof row.campaign_id !== "string") {
    return null;
  }
  return { id: row.id, campaignId: row.campaign_id };
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

async function readHistory(
  env: GmAssistantEnv,
  callerToken: string,
  conversationId: string,
  fetchImpl: UpstreamFetch,
): Promise<ChatMessage[] | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `assistant_messages?conversation_id=eq.${encodeURIComponent(conversationId)}&select=role,content,image_paths&order=created_at.desc,id.desc&limit=100`,
    fetchImpl,
  );
  if (status !== 200) return null;
  const history: ChatMessage[] = [];
  // Newest 100 come back newest first; the model wants oldest first.
  for (const row of [...rows].reverse()) {
    if (row.role !== "user" && row.role !== "assistant") continue;
    const content = typeof row.content === "string" ? row.content : "";
    // An image-only turn says nothing in its text (#413). Only the message
    // being sent now carries its images to the model (#414); an earlier
    // turn stands in as this note, so the model knows pictures came before
    // without every image of the conversation being re-sent each turn.
    const imageCount = Array.isArray(row.image_paths)
      ? row.image_paths.length
      : 0;
    if (!content.trim() && imageCount === 0) continue;
    history.push({
      role: row.role,
      content: content.trim() ? content : imageOnlyMessageNote(imageCount),
    });
  }
  return history;
}

async function readSavedModel(
  env: GmAssistantEnv,
  callerToken: string,
  userId: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<string | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `assistant_settings?campaign_id=eq.${encodeURIComponent(campaignId)}&gm_id=eq.${encodeURIComponent(userId)}&select=model`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  const model = (rows[0] as { model?: unknown }).model;
  return typeof model === "string" && model.trim() ? model.trim() : null;
}

/**
 * True for an attached image's path when it is exactly the caller's own file
 * of this conversation: `<caller id>/<conversation id>/<filename>`, three
 * segments, none empty and none `.` or `..`. A prefix check would let a path
 * climb out of the folder once the server reads those bytes back for the
 * model (#414), so the segments are checked, as the builder's document ids
 * are (#382).
 */
function isOwnMessageImagePath(
  path: string,
  callerId: string,
  conversationId: string,
): boolean {
  const segments = path.split("/");
  return (
    segments.length === 3 &&
    segments[0] === callerId &&
    segments[1] === conversationId &&
    segments[2].length > 0 &&
    !segments.includes(".") &&
    !segments.includes("..")
  );
}

/**
 * The model the GM picked for images (#411's options screen, #414), read
 * with the caller's own JWT from their own settings row: `model: null`
 * when they have picked none, which reads as "ask them to pick one". A
 * failed read (`ok: false`) is a failure of this turn instead (#994) —
 * the GM already picked a model, so reporting "none picked" would send
 * them to pick the one they have. This only reads the row; whether the
 * model may be used at all (allowed, and marked as taking images) is
 * the chat path's check.
 */
async function readSavedVisionModel(
  env: GmAssistantEnv,
  callerToken: string,
  userId: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<{ ok: true; model: string | null } | { ok: false }> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `assistant_settings?campaign_id=eq.${encodeURIComponent(campaignId)}&gm_id=eq.${encodeURIComponent(userId)}&select=vision_model`,
    fetchImpl,
  );
  if (status !== 200) return { ok: false };
  if (rows.length === 0) return { ok: true, model: null };
  const model = (rows[0] as { vision_model?: unknown }).vision_model;
  return {
    ok: true,
    model: typeof model === "string" && model.trim() ? model.trim() : null,
  };
}

async function saveMessage(
  env: GmAssistantEnv,
  callerToken: string,
  conversationId: string,
  role: "user" | "assistant",
  content: string,
  stoppedPartway: boolean,
  fetchImpl: UpstreamFetch,
  imagePaths: readonly string[] = [],
  // Whether the model writing an assistant reply takes tools (#977):
  // saved beside the reply so its no-tools notice follows the model
  // that wrote it, not the model chosen later. Null on the GM's own
  // messages.
  modelTakesTools: boolean | null = null,
): Promise<string | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    "assistant_messages?select=id",
    fetchImpl,
    {
      method: "POST",
      prefer: "return=representation",
      body: {
        conversation_id: conversationId,
        role,
        content,
        stopped_partway: stoppedPartway,
        image_paths: imagePaths,
        model_takes_tools: role === "assistant" ? modelTakesTools : null,
      },
    },
  );
  if (status !== 200 && status !== 201) return null;
  const id = rows[0]?.id;
  return typeof id === "string" ? id : null;
}

export function outlineRevisionInstruction(): string {
  return (
    `The GM asked to revise the campaign outline. Return the complete ` +
    `replacement outline wrapped between ${OUTLINE_PROPOSAL_BEGIN} and ` +
    `${OUTLINE_PROPOSAL_END} on their own lines, with nothing else outside ` +
    `the markers.`
  );
}

interface ChatRequestBody {
  conversationId: string;
  message: string;
  /** The images attached to this message (#413); empty when it has none. */
  imagePaths: string[];
  mode: AssistantRequestMode;
}

function parseChatBody(body: unknown): ChatRequestBody | null {
  if (!body || typeof body !== "object") return null;
  const { conversationId, message, mode, imagePaths } = body as Record<string, unknown>;
  if (typeof conversationId !== "string" || !UUID_PATTERN.test(conversationId)) {
    return null;
  }
  if (typeof message !== "string") return null;
  const trimmed = message.trim();
  if (trimmed.length > 20000) return null;
  // Attached images are paths in the caller's own storage folder (#413);
  // anything but a list of strings is a malformed request, and which
  // paths are the caller's own is checked once the conversation and the
  // caller are known, below.
  let paths: string[] = [];
  if (imagePaths !== undefined) {
    if (!Array.isArray(imagePaths) || imagePaths.length > GM_ASSISTANT_MAX_MESSAGE_IMAGES) {
      return null;
    }
    if (!imagePaths.every((entry) => typeof entry === "string" && entry.length > 0)) {
      return null;
    }
    paths = imagePaths as string[];
  }
  // A message needs text, images, or both.
  if (!trimmed && paths.length === 0) return null;
  if (mode !== undefined && mode !== "chat" && mode !== "outline-revision") {
    return null;
  }
  return {
    conversationId,
    message: trimmed,
    imagePaths: paths,
    mode: mode === "outline-revision" ? "outline-revision" : "chat",
  };
}

export async function handleChat(
  req: Request,
  env: GmAssistantEnv,
  caller: VerifiedCaller,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  options?: GmAssistantHandlerOptions,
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
  // The conversation lookup runs with the caller's JWT, so anyone who is
  // not the owning GM of its campaign sees nothing and gets the same
  // answer as for a conversation that does not exist. Only after that
  // ownership check does the not-set-up answer come back.
  const conversation = await lookupConversation(
    env,
    callerToken,
    chat.conversationId,
    fetchImpl,
  );
  if (!conversation) {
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
      "The GM assistant is not set up on this server.",
      mintReference(),
    );
  }
  // The attached images must be the GM's own files of this conversation: the
  // storage rules already refuse everyone else's bytes, and this keeps
  // another GM's paths off the message row as well (#413). The path has to
  // be exactly `<caller>/<conversation>/<filename>` — no empty or dot
  // segments — because the server now reads those bytes back for the model
  // (#414), and a prefix alone would let a path climb out of the folder.
  if (
    chat.imagePaths.some(
      (path) => !isOwnMessageImagePath(path, caller.sub, conversation.id),
    )
  ) {
    return errorResponse(
      req,
      env,
      400,
      "INVALID_REQUEST",
      "That request was not valid.",
      mintReference(),
    );
  }
  const history = await readHistory(env, callerToken, conversation.id, fetchImpl);
  if (!history) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, "history read failed");
  }
  // A message carrying images goes to the model the GM picked for images
  // (#414), and only a model the server config marks as taking images may
  // receive them. Without one — none picked, a row naming a model the
  // config does not mark, or no marked model at all — the GM is asked to
  // pick one in the options screen, and nothing is sent upstream and
  // nothing is saved, so the images they dropped are still there to send
  // once they have.
  const carriesImages = chat.imagePaths.length > 0;
  const visionRead = carriesImages
    ? await readSavedVisionModel(
        env,
        callerToken,
        caller.sub,
        conversation.campaignId,
        fetchImpl,
      )
    : null;
  // A settings read that failed is a failed turn (#994), never "no
  // model picked": the generic failure this path already answers with.
  if (carriesImages && visionRead && !visionRead.ok) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, "vision model settings read failed");
  }
  const visionModel = visionRead?.ok ? visionRead.model : null;
  if (
    carriesImages &&
    (!visionModel ||
      !modelAllowed(env, visionModel) ||
      !modelTakesImages(env, visionModel))
  ) {
    return errorResponse(
      req,
      env,
      400,
      "VISION_MODEL_REQUIRED",
      GM_ASSISTANT_PICK_VISION_MODEL_MESSAGE,
      mintReference(),
    );
  }
  // The images themselves, read from private storage with the caller's own
  // JWT before anything is saved — by the one stored-images read the
  // builder shares (#994), sized and typed by the bytes there: a set
  // that cannot be read whole fails the turn rather than reaching the
  // model half-seen.
  const storedImages = carriesImages
    ? await loadStoredImageDataUrls(
        {
          supabaseUrl: env.supabaseUrl,
          anonKey: env.anonKey,
          callerToken,
          fetchImpl,
          signal: req.signal,
          bucket: ASSISTANT_IMAGES_BUCKET,
        },
        chat.imagePaths,
      )
    : { ok: true as const, urls: [] as string[] };
  const imageDataUrls = storedImages.ok ? storedImages.urls : null;
  if (!imageDataUrls) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, "image read failed");
  }
  // Which model answers this turn, and whether it takes tools. An image
  // turn's model and its marks come from the config, so the turn needs no
  // model list of its own; a text turn picks the GM's saved chat model from
  // the endpoint's allowed list, as before.
  let chosen: string;
  if (visionModel) {
    chosen = visionModel;
  } else {
    const savedModel = await readSavedModel(
      env,
      callerToken,
      caller.sub,
      conversation.campaignId,
      fetchImpl,
    );
    const modelsResult = await fetchUpstreamModels(env, fetchImpl);
    if (!modelsResult.ok) {
      const ref = mintReference();
      return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, modelsResult.detail);
    }
    const available = modelsResult.models;
    chosen =
      (savedModel && available.some((model) => model.id === savedModel)
        ? savedModel
        : null) ?? available[0]?.id ?? "";
    if (!chosen) {
      const ref = mintReference();
      return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, "no usable model");
    }
  }
  const chosenTakesTools = modelTakesTools(env, chosen);
  const userSaved = await saveMessage(
    env,
    callerToken,
    conversation.id,
    "user",
    chat.message,
    false,
    fetchImpl,
    chat.imagePaths,
  );
  if (!userSaved) {    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, "user message save failed");
  }

  // The context is built here, on the server, from the GM's saved
  // references at request time. The request body carries no context text:
  // parseChatBody drops every other field, so anything context-like the
  // browser sends never reaches the model. An outline revision always
  // includes the current outline, whatever the saved choice says: the
  // server reads it and asks for a complete marked replacement.
  let built: BuiltAssistantContext;
  try {
    const choice = await readSavedContext(env, callerToken, caller.sub, conversation.campaignId, fetchImpl);
    if (chat.mode === "outline-revision") {
      choice.includeOutline = true;
    }
    built = await buildAssistantContext(env, callerToken, caller.sub, conversation.campaignId, choice, fetchImpl);
  } catch (error) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, `context build failed (${errorName(error)})`);
  }

  const rulesetName = await campaignRulesetName(
    env,
    callerToken,
    conversation.campaignId,
    fetchImpl,
  );
  // The GM's own turn: their words, or the note that they sent images, and
  // — when the message carries images — those images as image parts (#414),
  // the same OpenAI-compatible shape the builder's ticked images use
  // (#382). An image-only turn is never blank, so the note rides beside
  // them.
  const userParts: UpstreamChatContentPart[] =
    imageDataUrls.length > 0
      ? [
          {
            type: "text",
            text: chat.message || imageOnlyMessageNote(chat.imagePaths.length),
          },
          ...imageDataUrls.map((url) => ({
            type: "image_url" as const,
            image_url: { url },
          })),
        ]
      : [];
  const outgoing: UpstreamChatMessage[] = [
    { role: "system", content: systemPrompt(rulesetName) },
    ...(built.text
      ? [{ role: "system", content: `Campaign context chosen by the GM:\n\n${built.text}` }]
      : []),
    ...(chat.mode === "outline-revision"
      ? [{ role: "system", content: outlineRevisionInstruction() }]
      : []),
    ...history.map((turn) => ({ role: turn.role, content: turn.content })),
    {
      role: "user",
      content:
        userParts.length > 0
          ? userParts
          : chat.message || imageOnlyMessageNote(chat.imagePaths.length),
    },
  ];

  // The read tools (#402), the proposal tool (#407) and the post-draft
  // tool (#409) go with a chat turn. An outline revision asks for the
  // whole replacement outline between markers with nothing else
  // outside, and the outline is already in its context, so it offers
  // no tools (and so makes one model call). A model the server config
  // does not mark as taking tools (#410) is offered none either: the
  // turn falls back to v1 — the pinned context above is sent as
  // before, and the client shows the notice that this model can't
  // look things up or propose changes. An image turn's model is marked
  // the same way (#414), so a vision model gets the same tools when the
  // config marks it for them.
  const offeredTools =
    chat.mode === "chat" && chosenTakesTools
      ? [...gmReadToolDefinitions(), PROPOSE_CAMPAIGN_ITEM_TOOL, DRAFT_CHANNEL_POST_TOOL]
      : [];
  const upstreamAbort = new AbortController();
  const onClientAbort = (): void => upstreamAbort.abort();
  if (req.signal.aborted) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, "client gone before upstream start");
  }
  req.signal.addEventListener("abort", onClientAbort, { once: true });

  let upstream: Response;
  try {
    upstream = await fetchUpstreamChatCompletion(env, fetchImpl, {
      model: chosen,
      messages: outgoing,
      signal: upstreamAbort.signal,
      tools: offeredTools,
    });
  } catch (error) {
    req.signal.removeEventListener("abort", onClientAbort);
    // The client is gone or the network failed: keep the partial reply (if
    // any text arrived it is saved by the stream finalizer; here nothing
    // arrived yet) and report the generic failure.
    const ref = mintReference();
    return errorResponse(
      req,
      env,
      502,
      "UPSTREAM_ERROR",
      "The assistant request failed.",
      ref,
      `upstream chat failed (${errorName(error)})`,
    );
  }
  if (!upstream.ok || !upstream.body) {
    req.signal.removeEventListener("abort", onClientAbort);
    upstreamAbort.abort();
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The assistant request failed.", ref, `upstream chat status ${upstream.status}`);
  }

  const headers = corsHeaders(req, env);
  headers.set("Content-Type", "text/event-stream");
  headers.set("Cache-Control", "no-cache");
  headers.set("Connection", "keep-alive");

  let settled = false;
  // Set when the stream's proposals were saved on the reply it saved
  // as it ended (#407); the text-only finish below must not then save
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
      [],
      chosenTakesTools,
    ).then(
      (saved) => {
        if (!saved) {
          // No conversation id here: the log line carries only the
          // reference, code and fixed text (ticket #183).
          logServerError("REPLY_SAVE_FAILED", "assistant reply save failed");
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
  // stream error is then read as this hang-up, never logged (#609,
  // as the builder's #599).
  let clientGone = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      // The tool loop's current model-call reader (it changes with each
      // step), so a hang-up can cancel a parked read.
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      cancelReader = (): void => {
        reader?.cancel().catch(() => undefined);
      };
      let reply = "";
      let loopFailed = false;
      // Why the read loop failed, for the log line the error
      // event's reference points at (#609).
      let loopFailureDetail = "";
      // Proposal calls gathered step by step along the way, checked
      // and saved on the reply once the loop ends (#407).
      const pendingProposalCalls: AssembledToolCall[] = [];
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
        // The shared tool loop reads each model call's stream, streaming
        // its text to the GM, and runs the read tools the model calls,
        // sending their results back for the next call (#402). The
        // proposal tool (#407) never continues the loop: its calls are
        // collected through onToolCalls and checked after it.
        const loopResult = await runToolLoop({
          initialUpstream: upstream,
          messages: outgoing,
          fetchNext: (messages) =>
            fetchUpstreamChatCompletion(env, fetchImpl, {
              model: chosen,
              messages,
              signal: upstreamAbort.signal,
              tools: offeredTools,
            }),
          tools:
            offeredTools.length > 0
              ? [
                  ...gmReadLoopTools({
                    env,
                    callerToken,
                    fetchImpl,
                    campaignId: conversation.campaignId,
                  }),
                  proposeCampaignItemLoopTool(),
                  draftChannelPostLoopTool(),
                ]
              : [],
          maxCalls: GM_ASSISTANT_MAX_MODEL_CALLS,
          stoppedMessage: GM_ASSISTANT_STOPPED_AFTER_STEPS_MESSAGE,
          signal: upstreamAbort.signal,
          isClientGone: () => clientGone || req.signal.aborted,
          onContent: (content) => {
            if (!clientGone) enqueue(sseChunk(content));
          },
          onToolCalls: (calls) => {
            // A turn offered no tools (outline revision, or a model
            // outside the tool list) collects no proposal or draft
            // calls, whatever its stream carries (#1234).
            if (offeredTools.length === 0) return;
            for (const call of calls) {
              if (
                call.name === PROPOSE_CAMPAIGN_ITEM_TOOL_NAME ||
                call.name === DRAFT_CHANNEL_POST_TOOL_NAME
              ) {
                pendingProposalCalls.push(call);
              }
            }
          },
          onReader: (current) => {
            reader = current;
          },
        });
        reply = loopResult.reply;
        if (loopResult.failureDetail) {
          loopFailed = true;
          loopFailureDetail = loopResult.failureDetail;
        }
        // The loop finished naturally (a reply with no calls left, or
        // the step-limit note): check each proposal call gathered along
        // the way — the shared shape check beside the campaign's linked
        // world — save the reply once (its text, or a short generated
        // line when it holds proposals but no text), save each proposal
        // on that reply and stream its event, in tool-call order after
        // the streamed text (#407). A stopped or dropped reply never
        // reaches here with a client still attached, so its
        // half-gathered calls are dropped and only the partial text is
        // kept (below).
        if (
          loopResult.finishedNaturally &&
          !clientGone &&
          !req.signal.aborted &&
          pendingProposalCalls.length > 0
        ) {
          proposalsHandled = true;
          const worldId = await readCampaignWorldId(
            env,
            callerToken,
            conversation.campaignId,
            fetchImpl,
          );
          // The GM's approval mode (#412) decides which proposals are
          // marked auto below: their own settings row, read with their
          // own JWT, so another GM's mode never applies anything here.
          const approvalMode = await readApprovalMode(
            env,
            callerToken,
            caller.sub,
            conversation.campaignId,
            fetchImpl,
          );
          // Each call is checked in tool-call order; an edit's check
          // reads the item in this campaign (its world, or its notes),
          // and a draft's check reads the named channel in this
          // campaign, so the checking is asynchronous (#418, #419,
          // #409).
          const checked = await Promise.all(
            pendingProposalCalls.map((call) =>
              call.name === DRAFT_CHANNEL_POST_TOOL_NAME
                ? checkPostDraftCall(
                    env,
                    callerToken,
                    fetchImpl,
                    call.arguments,
                    conversation.campaignId,
                  )
                : checkProposalCall(
                    env,
                    callerToken,
                    fetchImpl,
                    call.arguments,
                    worldId,
                    conversation.campaignId,
                  ),
            ),
          );
          const proposalContent = reply.trim()
            ? reply
            : proposedChangesLine(checked.length);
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
              [],
              chosenTakesTools,
            );
          } catch {
            messageId = null;
          }
          if (!messageId) {
            // The events still go out (with no reply to belong to); the
            // log line carries only the code and fixed text.
            logServerError("REPLY_SAVE_FAILED", "assistant reply save failed");
          }
          for (const proposal of checked) {
            // A world proposal saved under auto-apply is marked auto in
            // its own payload, on the row and in the event alike, so the
            // GM's browser applies it without a click (#412). A post
            // draft is never marked: it only ever goes to the composer.
            const marked = markAutoProposal(proposal, approvalMode);
            let proposalId: string | null = null;
            if (messageId) {
              try {
                proposalId = await insertProposal(env, callerToken, fetchImpl, {
                  messageId,
                  kind: marked.kind,
                  proposal: marked.proposal,
                  state: marked.state,
                  problem: marked.state === "invalid" ? marked.problem : null,
                });
              } catch {
                proposalId = null;
              }
            }
            if (messageId && !proposalId) {
              logServerError(
                "REPLY_SAVE_FAILED",
                "assistant proposal save failed",
              );
            }
            const event: GmAssistantProposalEvent = {
              type: "proposal",
              proposalId,
              messageId,
              kind: marked.kind,
              state: marked.state,
              proposal: marked.proposal,
              ...(marked.state === "invalid"
                ? { problem: marked.problem }
                : {}),
            };
            enqueue(sseEvent(event));
          }
        }
      } catch (error) {
        // Only the caller's hang-up may count as clientGone: their
        // abort, a cancelled response stream, or a failed enqueue to
        // them. Any other error in the loop (a connection reset
        // while reading a 200 streaming body) is an upstream failure
        // for the finally below to log and show — ending silently
        // here saved it as a hang-up with no log and no reference
        // (#609, as the builder's #599).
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
        // A broken upstream stream: the stream already opened with
        // 200, so no status can carry this failure — send it as an
        // error event with the logged reference, as a first-call
        // failure reaches the GM. A caller who hung up is not
        // logged: their abort is what failed the read (#609).
        if (loopFailed && !clientGone && !req.signal.aborted) {
          const ref = mintReference();
          logServerError("UPSTREAM_ERROR", loopFailureDetail, {
            status: 502,
            route: `${req.method} ${GM_ASSISTANT_CHAT_PATH}`,
            ref,
          });
          enqueue(sseEvent({ type: "error", code: "UPSTREAM_ERROR", ref }));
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
      // noticed on a heartbeat write). Abort the upstream so the fake (and
      // the live test) observes the hang-up and the partial reply is kept.
      // Record the hang-up first: aborting the upstream errors the
      // model stream, and the parked read's AbortError must count as the
      // caller leaving, not as an upstream failure to log (#609).
      clientGone = true;
      stopHeartbeat();
      upstreamAbort.abort();
      cancelReader?.();
    },
  });

  return new Response(stream, { headers });
}
