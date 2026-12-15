/**
 * HTTP contract helpers shared by the AI functions (ticket #312): CORS
 * echoing only the site's own origin, and the generic-error response
 * (spec #10, story 29). Split out of the GM assistant's `handler.ts`
 * (ticket #151) and moved here so every AI function answers errors and
 * preflights the same way. Only the site's own origin is needed, so any
 * function's env object carrying `siteUrl` passes straight in.
 */
import { logServerError } from "./log.ts";

export function corsHeaders(req: Request, env: { siteUrl: string }): Headers {
  const headers = new Headers();
  const origin = req.headers.get("origin");
  if (origin && env.siteUrl && origin === env.siteUrl) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  return headers;
}

/**
 * Only the error's class name is ever logged: thrown fetch errors carry the
 * full request URL, which can hold user ids or an API key. A name that is
 * not a short plain word reads as "Error", so a hostile name cannot smuggle
 * text into the log; a non-Error throw keeps its old "unknown" label.
 */
export function errorName(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const name = error.name;
  return /^[A-Za-z]{1,40}$/.test(name) ? name : "Error";
}

export function errorResponse(
  req: Request,
  env: { siteUrl: string },
  status: number,
  code: string,
  message: string,
  ref: string,
  detailForLog?: string,
): Response {
  // One line per error response, so every reference a GM sees can be found
  // in the server log. Only the reference, code, status, method and path are
  // logged, plus the optional server-side detail: never the request body,
  // headers, token, prompt text or user ids. The line is assembled by
  // `logServerError`, which sanitizes every fragment (ticket #183).
  const path = new URL(req.url).pathname;
  logServerError(code, detailForLog ?? "", {
    status,
    route: `${req.method} ${path}`,
    ref,
  });
  const headers = corsHeaders(req, env);
  headers.set("Content-Type", "application/json");
  return Response.json({ code, message, ref }, { status, headers });
}

/**
 * Reads a request body as text, giving up once more than `maxBytes` have
 * arrived — also for chunked bodies with no Content-Length, where reading
 * the whole body first would buffer a huge payload before any size check
 * (ticket #163). Returns null when the cap is exceeded; the caller answers
 * 413. The count is bytes, not characters, so the cap matches a
 * Content-Length check exactly.
 */
export async function readBodyCapped(
  req: Request,
  maxBytes: number,
): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return text;
}
