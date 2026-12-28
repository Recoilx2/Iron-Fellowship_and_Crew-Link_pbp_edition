/**
 * The builder's wire protocol: the one shared source for the route paths
 * both the browser client (later tickets) and this server function must
 * agree on, so the two sides cannot drift. Mirrors the GM assistant's
 * protocol module (ticket #151).
 *
 * Dependency-free on purpose: the server side runs in the Edge Runtime
 * (web-standard APIs only, no npm imports), so this module may use
 * nothing but the language itself. The one exception is a type-only
 * import of the shared change shape below, erased at runtime.
 */
import type { RulesetChange } from "../shared/rulesetChanges.ts";
import type { PlaysetProposal } from "../shared/playsetProposals.ts";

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

// -- Target kind (#487, decision #359) --------------------------------------

/**
 * Which kind of target a builder conversation belongs to: the one
 * builder serves a ruleset or a playset, exactly one per conversation.
 * A chat request may name the kind; the server refuses a kind that
 * does not match the conversation's own target, exactly as it refuses
 * a conversation the caller cannot read.
 */
export type BuilderTargetKind = (typeof BUILDER_TARGET_KINDS)[number];

/** Every target kind a chat request may name. */
export const BUILDER_TARGET_KINDS = ["ruleset", "playset"] as const;

/** True when the value is a target kind a chat request may name. */
export function isBuilderTargetKind(
  value: unknown,
): value is BuilderTargetKind {
  return (BUILDER_TARGET_KINDS as readonly unknown[]).includes(value);
}

// -- Builder documents (#359, #377, #382) -----------------------------------
//
// The storage shape of a builder document, which the browser's uploads
// and the server's reads must agree on: the folder a playset's files sit
// under, and which file extensions name an image and its type.

/** The folder segment a playset's builder files sit under (decision #359). */
export function playsetDocumentFolder(playsetId: string): string {
  return `playset-${playsetId}`;
}

/** The MIME type each builder image extension names (#377, #382). */
const IMAGE_MIME_TYPES: ReadonlyArray<readonly [string, string]> = [
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
];

/**
 * The MIME type an image document's extension names, or null for none.
 * An image is not a text document piece, and `read_document` never
 * serves one as text — ticked images travel to the model as image
 * input instead (#382).
 */
export function imageMimeTypeForDocumentId(documentId: string): string | null {
  const lower = documentId.toLowerCase();
  for (const [extension, mimeType] of IMAGE_MIME_TYPES) {
    if (lower.endsWith(extension)) return mimeType;
  }
  return null;
}

/** True when a document id names an image file (PNG, JPEG or WebP). */
export function isImageDocumentId(documentId: string): boolean {
  return imageMimeTypeForDocumentId(documentId) !== null;
}

// -- Proposals (ticket #319, decision #309) ---------------------------------

/**
 * The tool the builder offers the model for proposing one ruleset
 * change: its arguments are one change (the shared `RulesetChange`
 * shape). The server checks every call's arguments against the
 * ruleset's current content with the change module before anything is
 * shown — the model's arguments are never trusted.
 */
export const PROPOSE_CHANGE_TOOL_NAME = "propose_change";

/**
 * The tool the builder offers the model for proposing one playset
 * item (#378, #393): its arguments are one NPC, location, lore,
 * random table, plot step or introduction proposal (the shared
 * `PlaysetProposal` shape). Only a playset target is
 * offered it; a ruleset target is offered `propose_change` instead.
 * The server checks every call against the shared shape check before
 * anything is shown, exactly as it checks a ruleset change.
 */
export const PROPOSE_PLAYSET_ITEM_TOOL_NAME = "propose_playset_item";

/**
 * A proposal as saved on its `builder_messages` row (the row's
 * `proposal` jsonb, with `proposal_state` beside it): the change the
 * model proposed, plus — for a proposal the server checked and refused,
 * saved `invalid` — the problem its check named. A pending proposal's
 * saved change is the checked `RulesetChange` for a ruleset target,
 * or the checked `PlaysetProposal` for a playset target (#378); an
 * invalid one's change is whatever the tool call carried (possibly
 * not a change or an item at all), kept so the card can show what was
 * refused.
 */
export interface BuilderSavedProposal {
  // A pending proposal's change is a `RulesetChange` or a
  // `PlaysetProposal`; an invalid one's is whatever the tool call carried.
  change: unknown;
  problem?: string;
  // What the change replaced, recorded beside the change by the
  // apply function when the proposal is marked applied (#593), so
  // an applied remove's card still previews what it removed.
  before?: unknown;
}

/**
 * The stream events of one chat reply, as `data:` payloads beside the
 * plain `{ content }` text chunks the shared streaming client reads:
 *
 * - `proposal` — one checked, valid proposal call (`propose_change`
 *   for a ruleset target, `propose_playset_item` for a playset target,
 *   whose checked item rides as `change`), saved `pending` on the
 *   message `messageId` names (null when that save failed, so the
 *   card cannot be applied from the stream).
 * - `invalid-proposal` — one proposal call the check refused, saved
 *   `invalid` with its `problem`.
 * - `error` — a follow-up model call in the document-reading loop
 *   failed after the stream had already opened (#591): the HTTP status
 *   can no longer change, so the failure rides the stream with the
 *   `UPSTREAM_ERROR` code and the server log's reference, and the
 *   client throws it like a first-call failure.
 *
 * One reply may carry several of each, in tool-call order, after its
 * streamed text. Each proposal gets its own message row — the row the
 * creator's Apply marks applied (#330) — whose content is the reply's
 * text (a fixed line when the reply carried none, as the table
 * requires non-blank content).
 */
export type BuilderStreamEvent =
  | { content: string }
  | { type: "error"; code: "UPSTREAM_ERROR"; ref: string }
  | {
      type: "proposal";
      messageId: string | null;
      change: RulesetChange | PlaysetProposal;
    }
  | {
      type: "invalid-proposal";
      messageId: string | null;
      change: unknown;
      problem: string;
    };

// -- Document reading (ticket #326, decisions #308, #309, #328) ------------

/**
 * The tool the builder offers the model for reading one piece of a
 * ticked document: its arguments are `{ documentId, piece }`, the
 * document's ticked id and the zero-based piece index. The server
 * runs the tool loop (decision #309).
 */
export const READ_DOCUMENT_TOOL_NAME = "read_document";

/** Characters per document piece (decision #308). */
export const DOCUMENT_PIECE_CHARS = 12000;

/** Model calls one builder reply may make before it stops (#326). */
export const BUILDER_MAX_MODEL_CALLS = 8;

/** The note appended when the eighth call still needs another (#326). */
export const BUILDER_STOPPED_AFTER_STEPS_MESSAGE =
  "stopped after 8 steps; ask me to continue";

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
