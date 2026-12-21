/**
 * The single choke point for the AI functions' server error logs (ticket
 * #183, shared by ticket #312): every line carries a reference, in the
 * `[<function>] ref=` shape as the error responses, prefixed with the
 * function the route belongs to (the route's first path segment:
 * `[gm-assistant]` for the assistant's routes, `[builder]` for the
 * builder's; ticket #592), and every free-text
 * fragment is sanitized here so no conversation or user id, URL or
 * secret can reach a log line. Raw `console.error`, `console.warn`,
 * `console.log`, `console.debug` and `console.info` are banned across
 * `supabase/functions` by lint; server errors go through this helper
 * (the client-side twin is `src/functions/errorReference.ts`).
 */
import { mintReference } from "./caller.ts";

const MAX_DETAIL_LENGTH = 300;
const MAX_CODE_LENGTH = 64;
/** `route` is a method plus a path (`POST /gm-assistant/chat`): a longer
 * one has no business in a log line, so it is capped separately. */
const MAX_ROUTE_LENGTH = 120;

/** A UUID anywhere in a fragment is an id: it never logs as itself. */
const UUID_ANYWHERE =
  /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;

/** A URL can carry ids, tokens or a key in its query: never logged raw. */
const URL_ANYWHERE = /[a-z][a-z0-9+.-]*:\/\/\S+/gi;

/**
 * Reduces a fragment to a safe one: control characters are stripped (so a
 * hostile string cannot forge extra log lines), whitespace collapses, URLs
 * and UUID-shaped ids become placeholders, and the result is capped.
 * Callers pass only static text; this is defence in depth, not licence.
 */
function sanitizeFragment(text: string, maxLength: number): string {
  return text
    // Replacing control characters with a space is the point: a newline
    // in a hostile detail must not forge a second log line.
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(URL_ANYWHERE, "[url]")
    .replace(UUID_ANYWHERE, "[id]")
    .slice(0, maxLength);
}

/**
 * Logs one server error line and returns the reference it carries. The
 * reference is the caller's when one exists (so the log line and the body
 * a GM sees stay the same, as in `errorResponse`), else a freshly minted
 * one. `status` and `route` are structured fields; `detail` is the only
 * free text, and it is sanitized before it logs. The line's prefix
 * is the route's first path segment -- the function the functions
 * server routed the request to (`/builder/...` logs as `[builder]`,
 * `/gm-assistant/...` as `[gm-assistant]`; #592) -- so this shared
 * module needs no list of functions and a future function logs
 * under its own name without a change here.
 */
export function logServerError(
  code: string,
  detail: string,
  context?: { status?: number; route?: string; ref?: string },
): string {
  const ref = context?.ref ?? mintReference();
  const safeRoute =
    context?.route !== undefined
      ? sanitizeFragment(context.route, MAX_ROUTE_LENGTH)
      : undefined;
  // The prefix names the function the route belongs to, so a builder
  // error never logs under the assistant's name (#592): it is the
  // route's first path segment, the segment the functions server
  // routes on. Only a plain slug segment counts, so a hostile route
  // cannot smuggle text into the prefix. Route-less callers (such as
  // the boot check) keep the assistant's name, as before.
  const prefix =
    safeRoute !== undefined
      ? (/^(?:\S+\s+)?\/([A-Za-z0-9][A-Za-z0-9-]*)(?:\/|\s|$)/.exec(
          safeRoute,
        )?.[1] ?? "gm-assistant")
      : "gm-assistant";
  const parts = [
    `[${prefix}] ref=${ref}`,
    `code=${sanitizeFragment(code, MAX_CODE_LENGTH)}`,
  ];
  if (context?.status !== undefined) {
    parts.push(`status=${context.status}`);
  }
  if (safeRoute !== undefined) {
    parts.push(`route=${safeRoute}`);
  }
  const safeDetail = sanitizeFragment(detail, MAX_DETAIL_LENGTH);
  if (safeDetail) {
    parts.push(`detail=${safeDetail}`);
  }
  console.error(parts.join(" "));
  return ref;
}
