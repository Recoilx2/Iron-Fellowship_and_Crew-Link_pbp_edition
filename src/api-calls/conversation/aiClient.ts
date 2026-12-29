import { getSupabaseClient } from "config/supabase.config";
import {
  logFailureReference,
  mintErrorReference,
  rememberReference,
} from "functions/errorReference";

/**
 * Shared browser transport for AI conversation endpoints (ticket #313,
 * split out of the GM assistant client). The browser never sees a model
 * endpoint or its key: it calls the stack's own functions gateway,
 * which proxies to the configured model server. An endpoint is just a
 * path plus a JSON body or query, so the GM assistant and later the
 * builder share this code without either knowing the other's campaign
 * or ruleset. Every failure maps to a short generic error carrying the
 * server's reference code (or a minted one when the network itself
 * fails), so a panel can show it without exposing internal details.
 */

export interface ConversationModelOption {
  id: string;
  contextTokens: number;
  /**
   * Whether the server config marks this model as taking images
   * (#382); absent on lists that never say, true only when marked.
   */
  supportsImages?: boolean;
  /**
   * Whether the server config marks this model as taking tools (#410);
   * absent on lists that never say. A model explicitly marked false
   * gets no tools server-side, and the thread shows its notice.
   */
  supportsTools?: boolean;
}

export interface ConversationModelsResult {
  /** Host (and port) of the server's model endpoint; null when unknown. */
  endpointHost: string | null;
  models: ConversationModelOption[];
}

export interface ConversationStreamResult {
  text: string;
  /** True when the caller aborted before the reply finished. */
  aborted: boolean;
}

export class ConversationRequestError extends Error {
  code: string;
  status: number;
  ref: string | null;

  constructor(
    code: string,
    message: string,
    options: { status: number; ref?: string | null }
  ) {
    super(message);
    this.name = "ConversationRequestError";
    this.code = code;
    this.status = options.status;
    this.ref = options.ref ?? null;
    if (this.ref) {
      rememberReference(this, this.ref);
    }
  }
}

export function conversationFunctionsBaseUrl(): string {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  if (!url) {
    throw new Error("Supabase is not configured.");
  }
  return `${url.replace(/\/+$/, "")}/functions/v1`;
}

export async function conversationAuthHeaders(
  init?: RequestInit
): Promise<Headers> {
  const { data, error } = await getSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) {
    throw new ConversationRequestError(
      "UNAUTHORIZED",
      "Sign in again and retry.",
      {
        status: 401,
        ref: null,
      }
    );
  }
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

interface ErrorBody {
  code?: unknown;
  ref?: unknown;
}

/**
 * A network-level failure: a minted reference, logged once with the path.
 * This already logs, so wrapping its callers in `createApiFunction` would
 * log the same reference twice.
 */
const DEFAULT_FALLBACK_MESSAGE = "The request failed.";

export function conversationNetworkFailure(
  path: string,
  fallbackMessage: string = DEFAULT_FALLBACK_MESSAGE
): ConversationRequestError {
  const ref = mintErrorReference();
  logFailureReference(ref, `${path} network failure (status 0)`);
  return new ConversationRequestError("NETWORK_ERROR", fallbackMessage, {
    status: 0,
    ref,
  });
}

// Logs the reference it mints itself (see `conversationNetworkFailure`):
// do not wrap its callers in `createApiFunction`, or the same reference
// is logged twice.
export async function throwForConversationStatus(
  response: Response,
  path: string,
  fallbackMessage: string
): Promise<never> {
  let code = "UPSTREAM_ERROR";
  let ref: string | null = null;
  let body = "";
  try {
    body = await response.text();
    const parsed = JSON.parse(body) as ErrorBody;
    if (typeof parsed.code === "string" && parsed.code) {
      code = parsed.code;
    }
    if (typeof parsed.ref === "string" && parsed.ref) {
      ref = parsed.ref;
    }
  } catch {
    // A non-JSON failure still reports generically with a minted reference.
  }
  if (!ref && response.status !== 401) {
    // The server never logged this one, so the client does, with the
    // gateway's own text kept out of the UI but in the log.
    ref = mintErrorReference();
    logFailureReference(
      ref,
      `${path} status ${response.status}`,
      body.slice(0, 500)
    );
  }
  // The server's or gateway's own text is never carried: the message is
  // always the fixed client text, and the panel maps the code to its own.
  throw new ConversationRequestError(code, fallbackMessage, {
    status: response.status,
    ref,
  });
}

/**
 * Lists the models the server offers at an endpoint path, each with an
 * approximate context size, plus the host (never credentials or path) of
 * the endpoint the server sends material to, or null when it isn't
 * told. Throws ConversationRequestError with code NOT_SET_UP when the
 * operator has not configured a model server.
 */
export async function fetchConversationModels(args: {
  path: string;
  query?: Record<string, string>;
  signal?: AbortSignal;
  fallbackMessage?: string;
}): Promise<ConversationModelsResult> {
  const { path, query, signal } = args;
  const fallbackMessage = args.fallbackMessage ?? DEFAULT_FALLBACK_MESSAGE;
  let response: Response;
  try {
    const headers = await conversationAuthHeaders();
    const params = query ? `?${new URLSearchParams(query).toString()}` : "";
    response = await fetch(
      `${conversationFunctionsBaseUrl()}${path}${params}`,
      { headers, signal }
    );
  } catch (error) {
    if (error instanceof ConversationRequestError) {
      throw error;
    }
    throw conversationNetworkFailure(path, fallbackMessage);
  }
  if (!response.ok) {
    await throwForConversationStatus(response, path, fallbackMessage);
  }
  const parsed = (await response.json()) as {
    endpointHost?: unknown;
    models?: Array<{
      id?: unknown;
      context_tokens?: unknown;
      supports_images?: unknown;
      supports_tools?: unknown;
    }>;
  };
  const models = Array.isArray(parsed.models) ? parsed.models : [];
  return {
    endpointHost:
      typeof parsed.endpointHost === "string" && parsed.endpointHost
        ? parsed.endpointHost
        : null,
    models: models
      .filter((entry) => typeof entry.id === "string" && entry.id)
      .map((entry) => ({
        id: entry.id as string,
        contextTokens:
          typeof entry.context_tokens === "number" && entry.context_tokens > 0
            ? Math.trunc(entry.context_tokens)
            : 8192,
        supportsImages: entry.supports_images === true,
        supportsTools:
          typeof entry.supports_tools === "boolean"
            ? entry.supports_tools
            : undefined,
      })),
  };
}

/**
 * Sends one message to a conversation endpoint and streams the reply
 * back as server-sent events, reporting each content chunk as it
 * arrives. Resolves with the full reply; when the caller aborts, the
 * partial text resolves with aborted=true so the caller can mark the
 * reply stopped.
 */
export async function streamChatCompletion(args: {
  path: string;
  body: Record<string, unknown>;
  signal: AbortSignal;
  onChunk: (content: string) => void;
  /**
   * Other streamed events beside the reply text (a proposal, say), as
   * their parsed payloads. Error events still throw; content chunks
   * still go to onChunk only.
   */
  onEvent?: (event: unknown) => void;
  fallbackMessage?: string;
}): Promise<ConversationStreamResult> {
  const { path, body, signal, onChunk, onEvent } = args;
  const fallbackMessage = args.fallbackMessage ?? DEFAULT_FALLBACK_MESSAGE;
  let response: Response;
  try {
    const headers = await conversationAuthHeaders();
    headers.set("Content-Type", "application/json");
    response = await fetch(`${conversationFunctionsBaseUrl()}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error instanceof ConversationRequestError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      return { text: "", aborted: true };
    }
    throw conversationNetworkFailure(path, fallbackMessage);
  }
  if (!response.ok) {
    await throwForConversationStatus(response, path, fallbackMessage);
  }
  if (!response.body) {
    throw conversationNetworkFailure(path, fallbackMessage);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        // Heartbeat comments and the terminal marker carry no content.
        if (!trimmed.startsWith("data:")) {
          continue;
        }
        const payload = trimmed.slice("data:".length).trim();
        if (payload === "[DONE]") {
          continue;
        }
        let parsed: {
          content?: unknown;
          type?: unknown;
          code?: unknown;
          ref?: unknown;
        };
        try {
          parsed = JSON.parse(payload) as typeof parsed;
        } catch {
          continue;
        }
        // A mid-stream failure event (the builder's document loop
        // failing after its 200 opened, #591): the status can no
        // longer change, so the event carries the code and the
        // server's reference and throws like a first-call failure.
        // Server wording never reaches the screen beyond the code.
        if (
          parsed.type === "error" &&
          typeof parsed.code === "string" &&
          parsed.code &&
          typeof parsed.ref === "string" &&
          parsed.ref
        ) {
          throw new ConversationRequestError(parsed.code, fallbackMessage, {
            status: 502,
            ref: parsed.ref,
          });
        }
        if (typeof parsed.content === "string" && parsed.content) {
          text += parsed.content;
          onChunk(parsed.content);
        } else if (onEvent && typeof parsed.type === "string") {
          // A non-content event (a proposal, say): the endpoint's own
          // client reads it; endpoints without one never see it.
          onEvent(parsed);
        }
      }
      if (signal.aborted) {
        break;
      }
    }
  } catch (error) {
    if (error instanceof ConversationRequestError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      return { text, aborted: true };
    }
    throw conversationNetworkFailure(path, fallbackMessage);
  } finally {
    reader.releaseLock();
  }
  return { text, aborted: signal.aborted };
}
