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
 * invalid-proposal one). A reply the creator stops partway keeps its
 * text; tool calls gathered by then are dropped unchecked.
 *
 * Security: the conversation lookup and the creator check run first,
 * every read and write carries the caller's JWT (so the row-level
 * security rules stay the only gate on the data), the API key is only
 * ever sent upstream, and errors carry only a generic message plus a
 * correlation ID. A caller who is not the ruleset's creator sees the
 * same answer as for a conversation that does not exist.
 */
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import { systemPrompt } from "./env.ts";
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
  assembleToolCalls,
  checkProposalArguments,
} from "./proposals.ts";
import { readCreatorRuleset } from "./security.ts";
import {
  buildRulesetSummary,
  trimHistoryToContextLimit,
  type ChatHistoryMessage,
} from "./summary.ts";
import {
  PROPOSE_CHANGE_TOOL_NAME,
  approximateTokensForChars,
  type BuilderSavedProposal,
  type BuilderStreamEvent,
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
  rulesetId: string;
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
    `builder_conversations?id=eq.${encodeURIComponent(conversationId)}&select=id,ruleset_id`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  const row = rows[0] as { id?: unknown; ruleset_id?: unknown };
  if (typeof row.id !== "string" || typeof row.ruleset_id !== "string") {
    return null;
  }
  return { id: row.id, rulesetId: row.ruleset_id };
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
 * used when the request names no model. A failed read reads as no
 * pick; the allowed-list check on the chosen model still runs either
 * way, so a stale pick outside the list is refused, never sent.
 */
async function readSavedModel(
  env: BuilderEnv,
  callerToken: string,
  userId: string,
  fetchImpl: UpstreamFetch,
): Promise<string | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `builder_settings?user_id=eq.${encodeURIComponent(userId)}&select=model`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  const model = (rows[0] as { model?: unknown }).model;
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
  /** The model the request chose, or null to use the saved pick. */
  model: string | null;
}

function parseChatBody(body: unknown): ChatRequestBody | null {
  if (!body || typeof body !== "object") return null;
  const { conversationId, message, model } = body as Record<string, unknown>;
  if (typeof conversationId !== "string" || !UUID_PATTERN.test(conversationId)) {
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
  return {
    conversationId,
    message: trimmed,
    model: typeof model === "string" ? model.trim() : null,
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
  // check names the caller against the ruleset row, so anyone who is
  // not the ruleset's creator sees nothing and gets the same answer as
  // for a conversation that does not exist. Only after that gate does
  // the not-set-up answer come back.
  const conversation = await lookupConversation(
    env,
    callerToken,
    chat.conversationId,
    fetchImpl,
  );
  const ruleset = conversation
    ? await readCreatorRuleset(
        env,
        callerToken,
        caller.sub,
        conversation.rulesetId,
        fetchImpl,
      )
    : null;
  if (!conversation || !ruleset) {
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
    chat.model ?? (await readSavedModel(env, callerToken, caller.sub, fetchImpl));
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

  const history = await readHistory(env, callerToken, conversation.id, fetchImpl);
  if (!history) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, "history read failed");
  }

  // The summary is built here, on the server, from the creator-checked
  // ruleset row: names and ids plus every setting, never the full
  // content (decision #309). The request body carries no context text:
  // parseChatBody drops every other field, so anything context-like
  // the browser sends never reaches the model.
  const instruction = systemPrompt(ruleset.name);
  const summary = buildRulesetSummary(ruleset);
  const reservedTokens =
    approximateTokensForChars(instruction.length) +
    approximateTokensForChars(summary.length) +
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

  const outgoing = [
    { role: "system", content: instruction },
    { role: "system", content: summary },
    ...trimmedHistory.map((turn) => ({ role: turn.role, content: turn.content })),
    { role: "user", content: chat.message },
  ];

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
      tools: [PROPOSE_CHANGE_TOOL],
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
          // reference, code and fixed text.
          logServerError("REPLY_SAVE_FAILED", "builder reply save failed");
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

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const reader = upstream.body!.getReader();
      cancelReader = (): void => {
        reader.cancel().catch(() => undefined);
      };
      const decoder = new TextDecoder();
      let buffer = "";
      let reply = "";
      let clientGone = false;
      const toolCallPieces: UpstreamToolCallDelta[] = [];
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
          clientGone = true;
        }
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            const content = upstreamChatDeltaContent(line);
            if (content) {
              reply += content;
              if (!clientGone) enqueue(sseChunk(content));
            }
            // Tool-call pieces are gathered, not streamed: a call can
            // only be checked once every piece of it has arrived.
            for (const piece of upstreamChatDeltaToolCalls(line)) {
              toolCallPieces.push(piece);
            }
          }
          if (clientGone) break;
        }
        buffer += decoder.decode();
        // The upstream finished: check each propose_change call,
        // save it on its own message row and send its event, in
        // tool-call order after the streamed text. A stopped or
        // dropped reply never reaches here with a client still
        // attached, so its half-gathered calls are dropped and only
        // the partial text is kept (below).
        if (!clientGone && !req.signal.aborted) {
          const proposalContent = reply.trim()
            ? reply
            : EMPTY_REPLY_PROPOSAL_CONTENT;
          for (const call of assembleToolCalls(toolCallPieces)) {
            if (call.name !== PROPOSE_CHANGE_TOOL_NAME) continue;
            proposalsHandled = true;
            const checked = checkProposalArguments(
              call.arguments,
              ruleset.content,
              ruleset.settings,
            );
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
              // from); the log line carries only the fixed text.
              logServerError(
                "REPLY_SAVE_FAILED",
                "builder proposal save failed",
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
      } catch {
        clientGone = true;
      } finally {
        stopHeartbeat();
        cancelReader = undefined;
        req.signal.removeEventListener("abort", onAbort);
        try {
          if (!clientGone) enqueue("data: [DONE]\n\n");
          controller.close();
        } catch {
          clientGone = true;
        }
        await finish(reply, clientGone || req.signal.aborted);
      }
    },
    cancel() {
      // Fires when the runtime drops the response stream (browser hang-up
      // noticed on a heartbeat write). Abort the upstream so the stand-in
      // (and the live test) observes the hang-up and the partial reply is
      // kept.
      stopHeartbeat();
      upstreamAbort.abort();
      cancelReader?.();
    },
  });

  return new Response(stream, { headers });
}
