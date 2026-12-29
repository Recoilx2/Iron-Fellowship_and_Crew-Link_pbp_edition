/**
 * Upstream model calls shared by the AI functions (spec #10, ticket
 * #312): the list-models call that feeds the model picker, filtered by
 * the operator's allow-list, the streamed chat-completions call, and the
 * host helper that tells GMs where their material goes. Split out of the
 * GM assistant's `handler.ts` (ticket #151); the chat-completions call
 * moved here from its `chat.ts` with the same move, so the assistant and
 * the builder send model requests one way only.
 *
 * The API key is only ever sent here, upstream; it never appears in a
 * response, an error or a log.
 */
import { errorName } from "./http.ts";

/**
 * Every outgoing call — PostgREST reads with the caller's JWT and the
 * upstream model calls with the server-side key. Tests inject a fake; the
 * runtime passes `fetch`.
 */
export type UpstreamFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** The upstream settings every AI function's env carries. */
export interface UpstreamConfig {
  /** Base URL of the OpenAI-compatible endpoint; blank means not set up. */
  endpoint: string;
  /** Server-side API key; never returned, logged or forwarded to browsers. */
  apiKey: string;
  /** Raw comma-separated allow-list; blank means every upstream model. */
  allowedModels: string;
  /**
   * Raw comma-separated list of allowed model ids that take images
   * (#382); blank or absent means no model takes images. The images a
   * caller ticks travel only to a model this list marks.
   */
  imageModels?: string;
  /**
   * Raw comma-separated list of allowed model ids that take tools
   * (#410); blank or absent means every allowed model takes tools, the
   * behaviour before the mark existed. When the operator sets the list,
   * a model outside it is offered no tools and falls back to the
   * pinned-context-only reply.
   */
  toolModels?: string;
  /** Raw default context size; blank or invalid means 8192. */
  contextTokens: string;
}

export const DEFAULT_CONTEXT_TOKENS = 8192;

export function parseAllowedModels(raw: string): string[] | null {
  const ids = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return ids.length > 0 ? ids : null;
}

/**
 * True when the operator's allow-list permits this model. A blank list
 * allows every upstream model.
 */
export function modelAllowed(env: UpstreamConfig, modelId: string): boolean {
  const allowList = parseAllowedModels(env.allowedModels);
  return allowList === null || allowList.includes(modelId);
}

/**
 * True when the server config marks this model as taking images (#382).
 * A blank list marks none: an image only ever goes to a marked model, so
 * a GM who has picked no vision model is asked to pick one (#414).
 */
export function modelTakesImages(env: UpstreamConfig, modelId: string): boolean {
  const imageList = parseAllowedModels(env.imageModels ?? "");
  return imageList?.includes(modelId) ?? false;
}

/**
 * True when the server config marks this model as taking tools (#410). A
 * blank list marks every model, the behaviour before the mark existed.
 */
export function modelTakesTools(env: UpstreamConfig, modelId: string): boolean {
  const toolList = parseAllowedModels(env.toolModels ?? "");
  return toolList === null || toolList.includes(modelId);
}

export function defaultContextTokens(raw: string): number {
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_CONTEXT_TOKENS;
}

export interface UpstreamModel {
  id: string;
  contextTokens: number;
  /** Whether the server config marks this model as taking images (#382). */
  supportsImages: boolean;
  /**
   * Whether the server config marks this model as taking tools (#410);
   * true for every model while the config lists none.
   */
  supportsTools: boolean;
}

export async function fetchUpstreamModels(
  env: UpstreamConfig,
  fetchImpl: UpstreamFetch,
): Promise<{ ok: true; models: UpstreamModel[] } | { ok: false; detail: string }> {
  const fallback = defaultContextTokens(env.contextTokens);
  const allowList = parseAllowedModels(env.allowedModels);
  let response: Response;
  try {
    const headers = new Headers();
    if (env.apiKey.trim()) {
      headers.set("Authorization", `Bearer ${env.apiKey}`);
    }
    response = await fetchImpl(
      `${env.endpoint.replace(/\/+$/, "")}/models`,
      { headers },
    );
  } catch (error) {
    return {
      ok: false,
      detail: `models request failed (${errorName(error)})`,
    };
  }
  if (!response.ok) {
    return { ok: false, detail: `models upstream status ${response.status}` };
  }
  let data: Array<Record<string, unknown>> = [];
  try {
    const parsed: unknown = JSON.parse(await response.text());
    const list = (parsed as { data?: unknown }).data;
    data = Array.isArray(list) ? (list as Array<Record<string, unknown>>) : [];
  } catch {
    return { ok: false, detail: "models upstream body was not JSON" };
  }
  const models: UpstreamModel[] = [];
  for (const entry of data) {
    if (!entry || typeof entry.id !== "string" || !entry.id) continue;
    if (allowList && !allowList.includes(entry.id)) continue;
    const reported =
      typeof entry.context_length === "number" && entry.context_length > 0
        ? Math.trunc(entry.context_length)
        : typeof entry.contextLength === "number" && entry.contextLength > 0
          ? Math.trunc(entry.contextLength)
          : fallback;
    models.push({
      id: entry.id,
      contextTokens: reported,
      // The same marks the chat paths read, so the picker and a turn cannot
      // disagree about what a model takes (#414).
      supportsImages: modelTakesImages(env, entry.id),
      // Blank tool config marks every model: the pre-#410 behaviour.
      supportsTools: modelTakesTools(env, entry.id),
    });
  }
  return { ok: true, models };
}

/** One tool call an assistant message carries back to the model. */
export interface UpstreamChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/**
 * One part of a message's content when the content is not plain text
 * (#382): the caller's words as a `text` part, or an image as an
 * `image_url` part carrying a data URL — the OpenAI-compatible image
 * input shape.
 */
export type UpstreamChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/**
 * One message sent to the model: a role and its text — or, for a user
 * message carrying ticked images (#382), its text and image parts. A
 * message in a tool loop (#326) may also carry the calls it made
 * (`tool_calls`, on an assistant message) or the call it answers
 * (`tool_call_id`, on a `tool` message); a caller outside a loop sets
 * neither, so its wire messages stay exactly `{ role, content }`.
 */
export interface UpstreamChatMessage {
  role: string;
  content: string | UpstreamChatContentPart[];
  tool_calls?: UpstreamChatToolCall[];
  tool_call_id?: string;
}

/**
 * One tool offered to the model (ticket #319): its name, what it is for,
 * and the JSON-schema shape of its arguments. The wire form is the
 * OpenAI-compatible function tool built below; a caller that offers no
 * tools sends exactly the request it always has.
 */
export interface UpstreamToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Posts one streaming chat-completions request upstream and returns the
 * response untouched: the caller owns the streamed body, the client's
 * abort signal (forwarded upstream, so hanging up upstream stops the
 * model call) and every error answer. The request body is exactly
 * `{ model, messages, stream: true }` — plus, when the caller offers
 * tools, those tools as OpenAI function tools with parallel calls
 * allowed — with the server-side key sent as the bearer token only when
 * one is configured.
 */
export async function fetchUpstreamChatCompletion(
  env: UpstreamConfig,
  fetchImpl: UpstreamFetch,
  request: {
    model: string;
    messages: readonly UpstreamChatMessage[];
    signal: AbortSignal;
    tools?: readonly UpstreamToolDefinition[];
  },
): Promise<Response> {
  const headers = new Headers();
  headers.set("Content-Type", "application/json");
  if (env.apiKey.trim()) {
    headers.set("Authorization", `Bearer ${env.apiKey}`);
  }
  const tools = request.tools ?? [];
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
    stream: true,
  };
  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
    body.parallel_tool_calls = true;
  }
  return fetchImpl(
    `${env.endpoint.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: request.signal,
    },
  );
}

/**
 * Host (and port) of the configured endpoint, for telling GMs where their
 * material goes. Never userinfo, path, query or key; null when unset or
 * unparseable.
 */
export function endpointHostOf(endpoint: string): string | null {
  if (!endpoint.trim()) return null;
  try {
    return new URL(endpoint.trim()).host || null;
  } catch {
    return null;
  }
}
