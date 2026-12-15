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

export function defaultContextTokens(raw: string): number {
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_CONTEXT_TOKENS;
}

export interface UpstreamModel {
  id: string;
  contextTokens: number;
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
    models.push({ id: entry.id, contextTokens: reported });
  }
  return { ok: true, models };
}

/** One message sent to the model: a role and its text. */
export interface UpstreamChatMessage {
  role: string;
  content: string;
}

/**
 * Posts one streaming chat-completions request upstream and returns the
 * response untouched: the caller owns the streamed body, the client's
 * abort signal (forwarded upstream, so hanging up upstream stops the
 * model call) and every error answer. The request body is exactly
 * `{ model, messages, stream: true }`, with the server-side key sent as
 * the bearer token only when one is configured.
 */
export async function fetchUpstreamChatCompletion(
  env: UpstreamConfig,
  fetchImpl: UpstreamFetch,
  request: { model: string; messages: readonly UpstreamChatMessage[]; signal: AbortSignal },
): Promise<Response> {
  const headers = new Headers();
  headers.set("Content-Type", "application/json");
  if (env.apiKey.trim()) {
    headers.set("Authorization", `Bearer ${env.apiKey}`);
  }
  return fetchImpl(
    `${env.endpoint.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ model: request.model, messages: request.messages, stream: true }),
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
