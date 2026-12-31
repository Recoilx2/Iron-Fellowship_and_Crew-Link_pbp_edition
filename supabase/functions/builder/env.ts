/**
 * Deployment config and prompt text for the builder function (spec #248,
 * ticket #316). The builder is a route family in the same functions
 * server as the GM assistant, sharing its endpoint, key and allowed
 * models (decision #309), so its env shape is the same assembly of the
 * shared settings under `../_shared/ai/`; this file keeps the builder's
 * own prompt beside that shape.
 */
import type { JwkSet } from "../_shared/ai/caller.ts";

export type { JwkSet, RsaPublicJwk } from "../_shared/ai/caller.ts";
export type { UpstreamFetch } from "../_shared/ai/upstream.ts";

/** Deployment config, built from the environment by the runtime wiring. */
export interface BuilderEnv {
  /** Base URL of the OpenAI-compatible endpoint; blank means not set up. */
  endpoint: string;
  /** Server-side API key; never returned, logged or forwarded to browsers. */
  apiKey: string;
  /** Raw comma-separated allow-list; blank means every upstream model. */
  allowedModels: string;
  /**
   * Raw comma-separated list of allowed model ids that take images
   * (#382); blank means no model takes images, so a message with a
   * ticked image is refused asking the creator to pick one that does.
   */
  imageModels: string;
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
}

/**
 * The system prompt naming the creator's playset (#487): the builder
 * for a playset is this one builder aimed at a playset target, so it
 * answers about that playset alone. When it suggests an NPC, a
 * location, a lore entry, a random table, a scene or the
 * introduction it proposes it through the
 * `propose_playset_item` tool (#378, #393), whose card the creator
 * applies or dismisses, and it reads ticked documents through
 * `read_document`, as the ruleset prompt does.
 */
export function playsetSystemPrompt(playsetName: string): string {
  const label = playsetName.trim();
  const named = label ? ` "${label}"` : "";
  return (
    `You are the builder assistant for the playset${named}. ` +
    `You help its creator set up and understand their own playset: ` +
    `answer questions about it and discuss what it should hold. When ` +
    `you suggest an NPC, a location, a lore entry, a random table, a ` +
    `scene or the introduction, propose it with ` +
    `the propose_playset_item tool (one call per item) instead of ` +
    `describing it in words. A scene is a set piece in a chapter: ` +
    `how it opens, what's at stake and what's meant to happen. ` +
    `You never change the playset yourself; ` +
    `the creator decides what to use. When the creator ticks ` +
    `documents for a conversation, read each one through the ` +
    `read_document tool, piece by piece, instead of expecting it in ` +
    `the prompt.`
  );
}

/**
 * The system prompt naming the creator's ruleset. The builder only ever
 * answers about the ruleset in this conversation, so it must say
 * plainly that it changes nothing itself and the creator decides: when
 * it suggests a change it proposes it through the `propose_change`
 * tool (#319), whose card the creator applies or dismisses.
 */
export function systemPrompt(rulesetName: string): string {
  const label = rulesetName.trim();
  const named = label ? ` "${label}"` : "";
  return (
    `You are the ruleset builder assistant for the ruleset${named}. ` +
    `You help its creator understand and adapt their own ruleset: explain ` +
    `what is in it, and when you suggest a change, propose it with the ` +
    `propose_change tool (one call per change) instead of describing it ` +
    `in words. You never change the ruleset yourself; the creator ` +
    `decides what to use. When the creator ticks documents for a ` +
    `conversation, read each one through the read_document tool, ` +
    `piece by piece, instead of expecting it in the prompt.`
  );
}
