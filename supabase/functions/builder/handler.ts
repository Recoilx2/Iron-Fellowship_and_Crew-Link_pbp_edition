/**
 * Builder edge-function handler (spec #248, ticket #316): the router
 * for the `/builder/*` route family in the functions server
 * (decision #309). Pure web-standard request handler: no Deno or Node
 * APIs, so the same file runs in the Edge Runtime (wired up by
 * `supabase/functions/main/index.ts`) and in the repo's vitest suite
 * with an injected upstream fetch. It proxies to the same
 * operator-configured OpenAI-compatible endpoint as the GM assistant:
 *
 * - `GET /builder/models?rulesetId=<id>` (or `?playsetId=<id>`, #376)
 *   lists the endpoint's models filtered by the server's allow-list,
 *   each with an approximate context size. Only the target's creator
 *   may ask; exactly one target id must be named.
 * - `POST /builder/chat` takes `{ conversationId, message, model? }`,
 *   saves the creator's message and the streamed reply to
 *   `builder_messages`, and streams the reply back as server-sent
 *   events. The model is the request's chosen model, else the
 *   creator's saved builder pick, else the first allowed model; a
 *   chosen model outside the allowed list is refused. It is offered
 *   the `propose_change` tool (#319): each call is checked against the
 *   ruleset, saved on its own message as pending (or invalid, with the
 *   problem) and sent back as a proposal (or invalid-proposal) event
 *   in the stream.
 *
 * Security: the caller's JWT is verified in code (the shared check,
 * ticket #312) and the creator check runs before anything else on
 * every route. Every database read and write goes through PostgREST
 * with the caller's JWT, so the row-level security rules stay a gate
 * beside the in-code check; the service role is never used. The API
 * key never appears in a response or log. Errors carry only a
 * generic message plus a correlation ID.
 */
import {
  BUILDER_CHAT_PATH,
  BUILDER_MODELS_PATH,
  isBuilderPath,
} from "./protocol.ts";
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import {
  corsHeaders,
  errorName,
  errorResponse,
} from "../_shared/ai/http.ts";
import {
  mintReference,
  verifyCaller,
  type VerifiedCaller,
} from "../_shared/ai/caller.ts";
import { endpointHostOf, fetchUpstreamModels } from "../_shared/ai/upstream.ts";
import {
  readCreatorPlayset,
  readCreatorRuleset,
  type BuilderPlaysetRow,
  type BuilderRulesetRow,
} from "./security.ts";
import { handleChat } from "./chat.ts";
import type { BuilderHandlerOptions } from "./handlerOptions.ts";

export type { BuilderEnv, UpstreamFetch } from "./env.ts";
export type { BuilderHandlerOptions } from "./handlerOptions.ts";

async function handleModels(
  req: Request,
  env: BuilderEnv,
  caller: VerifiedCaller,
  callerToken: string,
  fetchImpl: UpstreamFetch,
): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const rulesetId = params.get("rulesetId")?.trim() ?? "";
  const playsetId = params.get("playsetId")?.trim() ?? "";
  // Exactly one target, named within the size bound, as a
  // conversation's target is (#487): neither or both is not a
  // request this route can answer.
  if (
    Boolean(rulesetId) === Boolean(playsetId) ||
    rulesetId.length > 200 ||
    playsetId.length > 200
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
  let creatorRow: BuilderRulesetRow | BuilderPlaysetRow | null;
  try {
    creatorRow = rulesetId
      ? await readCreatorRuleset(
          env,
          callerToken,
          caller.sub,
          rulesetId,
          fetchImpl,
        )
      : await readCreatorPlayset(
          env,
          callerToken,
          caller.sub,
          playsetId,
          fetchImpl,
        );
  } catch (error) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, `creator check failed (${errorName(error)})`);
  }
  if (!creatorRow) {
    return errorResponse(
      req,
      env,
      403,
      "FORBIDDEN",
      playsetId
        ? "Only the playset's creator can use the builder."
        : "Only the ruleset's creator can use the builder.",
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
  const result = await fetchUpstreamModels(env, fetchImpl);
  if (!result.ok) {
    const ref = mintReference();
    return errorResponse(req, env, 502, "UPSTREAM_ERROR", "The builder request failed.", ref, result.detail);
  }
  const headers = corsHeaders(req, env);
  headers.set("Content-Type", "application/json");
  return Response.json(
    {
      endpointHost: endpointHostOf(env.endpoint),
      models: result.models.map((model) => ({
        id: model.id,
        context_tokens: model.contextTokens,
        supports_images: model.supportsImages,
      })),
    },
    { headers },
  );
}

/**
 * Builds the builder request handler. `fetchImpl` performs both the
 * PostgREST calls (with the caller's JWT) and the upstream model calls
 * (with the server-side key); tests inject a fake, the runtime passes
 * fetch.
 */
export function createBuilderHandler(
  env: BuilderEnv,
  fetchImpl: UpstreamFetch = fetch,
  options?: BuilderHandlerOptions,
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") {
      if (isBuilderPath(url.pathname)) {
        const headers = corsHeaders(req, env);
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        headers.set(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type",
        );
        headers.set("Access-Control-Max-Age", "86400");
        return new Response(null, { status: 204, headers });
      }
      // Deliberately exempt from the one-line error log: a bodyless CORS
      // preflight refusal has no reference to show anyone.
      return new Response(null, { status: 404 });
    }
    const callerToken = (() => {
      const header = req.headers.get("authorization");
      const match = header ? /^Bearer (.+)$/.exec(header.trim()) : null;
      return match ? match[1] : null;
    })();
    const caller = await verifyCaller(req, env);
    if (!caller || !callerToken) {
      return errorResponse(
        req,
        env,
        401,
        "UNAUTHORIZED",
        "Sign in again and retry.",
        mintReference(),
      );
    }
    try {
      if (req.method === "GET" && url.pathname === BUILDER_MODELS_PATH) {
        return await handleModels(req, env, caller, callerToken, fetchImpl);
      }
      if (req.method === "POST" && url.pathname === BUILDER_CHAT_PATH) {
        return await handleChat(req, env, caller, callerToken, fetchImpl, options);
      }
    } catch (error) {
      return errorResponse(
        req,
        env,
        502,
        "UPSTREAM_ERROR",
        "The builder request failed.",
        mintReference(),
        `unhandled ${errorName(error)}`,
      );
    }
    return errorResponse(
      req,
      env,
      404,
      "FUNCTIONS_NOT_CONFIGURED",
      "No server functions are deployed yet",
      mintReference(),
    );
  };
}
