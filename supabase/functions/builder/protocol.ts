/**
 * The builder's wire protocol: the one shared source for the route paths
 * both the browser client (later tickets) and this server function must
 * agree on, so the two sides cannot drift. Mirrors the GM assistant's
 * protocol module (ticket #151).
 *
 * Dependency-free on purpose: the server side runs in the Edge Runtime
 * (web-standard APIs only, no npm imports), so this module may use
 * nothing but the language itself.
 */

// -- Routes ----------------------------------------------------------------

/** `GET` — the endpoint's model list, filtered by the operator's allow-list. */
export const BUILDER_MODELS_PATH = "/builder/models";
/** `POST` — one chat turn, streamed back as server-sent events. */
export const BUILDER_CHAT_PATH = "/builder/chat";

/** Every route the builder function serves. */
export const BUILDER_PATHS = [
  BUILDER_MODELS_PATH,
  BUILDER_CHAT_PATH,
] as const;

/** True when the pathname is one of the function's routes. */
export function isBuilderPath(pathname: string): boolean {
  return (BUILDER_PATHS as readonly string[]).includes(pathname);
}

// -- Sizes -----------------------------------------------------------------

/**
 * Approximate tokens for a character count: four characters per token,
 * rounded up — the GM assistant protocol's formula, kept identical here
 * so the builder's history trimming (decision #328) sizes text the same
 * way the assistant does.
 */
export function approximateTokensForChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.ceil(chars / 4);
}
