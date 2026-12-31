/**
 * Deployment config and prompt text for the GM assistant function
 * (spec #10). Split out of `handler.ts` (ticket #151): everything here is
 * about what the operator configured and what the model is told, not about
 * requests or routing. The settings the other AI functions share (the
 * upstream endpoint and key, the JWKS, the PostgREST base) live in the
 * shared modules under `../_shared/ai/` (ticket #312); this file keeps
 * the GM assistant's own env shape assembled from them and its prompt.
 */
import type { JwkSet } from "../_shared/ai/caller.ts";

export type { JwkSet, RsaPublicJwk } from "../_shared/ai/caller.ts";
export type { UpstreamFetch } from "../_shared/ai/upstream.ts";

/** Deployment config, built from the environment by the runtime wiring. */
export interface GmAssistantEnv {
  /** Base URL of the OpenAI-compatible endpoint; blank means not set up. */
  endpoint: string;
  /** Server-side API key; never returned, logged or forwarded to browsers. */
  apiKey: string;
  /** Raw comma-separated allow-list; blank means every upstream model. */
  allowedModels: string;
  /**
   * Raw comma-separated list of allowed model ids that take images
   * (#382, read by the models route's image-capable mark #411); blank or
   * absent means no model takes images.
   */
  imageModels?: string;
  /**
   * Raw comma-separated list of allowed model ids that take tools
   * (#410, read by the models route's tools mark and the chat path's
   * fallback); blank or absent means every allowed model takes tools,
   * the behaviour before the mark existed. A model outside the list is
   * offered no tools: the reply falls back to the pinned context alone.
   */
  toolModels?: string;
  /** Raw default context size; blank or invalid means 8192. */
  contextTokens: string;
  /** Public JWKS the caller's RS256 access token is verified against. */
  jwtJwks: JwkSet;
  /** PostgREST base URL (inside the stack network, e.g. http://api-gw:8000). */
  supabaseUrl: string;
  /** Anon key, sent as the PostgREST `apikey` header beside the caller JWT. */
  anonKey: string;
  /** The site's own origin; the only origin CORS ever echoes. */
  siteUrl: string;
  /**
   * The web container's base URL inside the stack network (e.g.
   * http://site:80); the server fetches built-in and config-file ruleset
   * JSON from it (#405, decision #416). Blank means ruleset lookups are
   * unavailable.
   */
  webContainerUrl?: string;
}

/**
 * The system prompt naming the campaign's ruleset by its catalogue name
 * (ticket #292), and saying the assistant can look the campaign up
 * itself (ticket #402). A blank name (the catalogue lookup found nothing) asks
 * simply for a play-by-post campaign, never for a guessed game.
 */
export function systemPrompt(rulesetName: string): string {
  const label = rulesetName.trim();
  const named = label ? ` using the ${label} ruleset` : "";
  return (
    `You are the GM assistant for a play-by-post campaign${named}. ` +
    `You only draft: suggest scenes, dialogue and ideas the GM may use, ` +
    `change or discard. You never post, change or decide anything yourself; ` +
    `the GM decides what to use. You can look up this campaign's NPCs, ` +
    `locations, lore, notes, chapters and scenes yourself with your tools, ` +
    `so search before you guess, and use what the GM pinned to the ` +
    `conversation as given.`
  );
}
