/**
 * The GM assistant's wire protocol: the one shared source for everything
 * the browser client and the gm-assistant server function must agree on
 * (ticket #151). Both sides import this file, so the outline-proposal
 * markers, the approximate token estimate, the context-reference types
 * and the function's route paths cannot drift between them.
 *
 * Dependency-free on purpose: the server side runs in the Edge Runtime
 * (web-standard APIs only, no npm imports), so this module may use
 * nothing but the language itself.
 */

// -- Routes ----------------------------------------------------------------

/** `GET` — the endpoint's model list, filtered by the operator's allow-list. */
export const GM_ASSISTANT_MODELS_PATH = "/gm-assistant/models";
/** `GET`/`POST` — per-item context sizes (saved choice, or a preview list). */
export const GM_ASSISTANT_CONTEXT_SIZE_PATH = "/gm-assistant/context-size";
/** `POST` — one chat turn, streamed back as server-sent events. */
export const GM_ASSISTANT_CHAT_PATH = "/gm-assistant/chat";

/** Every route the gm-assistant function serves. */
export const GM_ASSISTANT_PATHS = [
  GM_ASSISTANT_MODELS_PATH,
  GM_ASSISTANT_CONTEXT_SIZE_PATH,
  GM_ASSISTANT_CHAT_PATH,
] as const;

/** True when the pathname is one of the function's routes. */
export function isGmAssistantPath(pathname: string): boolean {
  return (GM_ASSISTANT_PATHS as readonly string[]).includes(pathname);
}

// -- Outline proposals -----------------------------------------------------

/**
 * Markers wrapping a complete replacement outline in an outline-revision
 * reply (ticket #133). The server asks the model to put the replacement
 * between these markers on their own lines with nothing else outside, so
 * the client can pull it out reliably; `extractOutlineProposal` does the
 * pulling on both sides of the wire.
 */
export const OUTLINE_PROPOSAL_BEGIN = "<<<OUTLINE-BEGIN>>>";
export const OUTLINE_PROPOSAL_END = "<<<OUTLINE-END>>>";

/**
 * Pulls the proposed outline from an assistant reply: the text between
 * the first begin marker and the last end marker, trimmed. Null when the
 * reply carries no complete proposal (a marker missing or nothing
 * between them).
 */
export function extractOutlineProposal(reply: string): string | null {
  const start = reply.indexOf(OUTLINE_PROPOSAL_BEGIN);
  const end = reply.lastIndexOf(OUTLINE_PROPOSAL_END);
  if (start < 0 || end < 0 || end <= start + OUTLINE_PROPOSAL_BEGIN.length) {
    return null;
  }
  const proposed = reply
    .slice(start + OUTLINE_PROPOSAL_BEGIN.length, end)
    .trim();
  return proposed.length > 0 ? proposed : null;
}

/** What the GM asked for: a normal chat turn or a dedicated outline revision. */
export type AssistantRequestMode = "chat" | "outline-revision";

// -- Images ------------------------------------------------------------------

/**
 * The private bucket a dropped image lands in (#413), one folder per owning
 * GM and conversation: `<uid>/<conversationId>/<filename>`. Its rules let an
 * image read and write exactly when its first folder is the caller and its
 * second is a conversation the caller owns, and the server reads an image
 * with the caller's own JWT so those rules stay the gate (#414). Shared
 * here because both sides name the bucket.
 */
export const ASSISTANT_IMAGES_BUCKET = "assistant-images";

/**
 * How many images one message may carry (#413). Each lands in the private
 * `assistant-images` bucket under the GM's own folder, and the message
 * carries their paths; a message may be images only, with no text.
 */
export const GM_ASSISTANT_MAX_MESSAGE_IMAGES = 8;

/**
 * What the GM is told when a message carries images and no model is set up
 * to see them (#414): the words the server refuses with, and — imported
 * by the panel's failure mapping — the words it shows for the server's
 * `VISION_MODEL_REQUIRED` code, so the browser and the function say one
 * thing. The panel's failure test pins the exact words the GM reads
 * (#994), so changing them is a deliberate, visible change there.
 */
export const GM_ASSISTANT_PICK_VISION_MODEL_MESSAGE =
  "Pick a vision model in the assistant options, then send the image again.";

/**
 * What an image-only message reads as to the model (#413). A model is never
 * sent a blank user turn, so the image parts travel beside this line
 * (#414).
 */
export function imageOnlyMessageNote(imageCount: number): string {
  return imageCount === 1
    ? "The GM sent an image with no text."
    : `The GM sent ${imageCount} images with no text.`;
}

// -- Tool loop ---------------------------------------------------------------

/** Model calls one GM assistant reply may make before it stops (spec #251, #417). */
export const GM_ASSISTANT_MAX_MODEL_CALLS = 8;

/** The note appended when the last allowed call still needs another. */
export const GM_ASSISTANT_STOPPED_AFTER_STEPS_MESSAGE =
  "stopped after 8 steps; ask me to continue";

// -- Proposal tools -----------------------------------------------------------

/**
 * The tool the model proposes a new campaign item with (ticket #407,
 * spec #251): one call proposes one item, its arguments the item
 * itself. The GM sees the proposal as a card and decides whether to
 * apply it; proposing changes nothing itself. Later kinds (#408's
 * locations, lore and notes) extend the same tool's kind list.
 */
export const PROPOSE_CAMPAIGN_ITEM_TOOL_NAME = "propose_campaign_item";

/**
 * The tool the model drafts a post for one of the campaign's channels
 * with (ticket #409, spec #251): one call drafts one post, naming the
 * channel and carrying the text. The GM sees the draft as a card and
 * sends it to that channel's composer themselves; drafting never
 * posts. The draft is saved on the reply through the same proposal
 * table the campaign-item proposals use, as kind "post-draft".
 */
export const DRAFT_CHANNEL_POST_TOOL_NAME = "draft_channel_post";

/**
 * One proposal event streamed back to the browser after the reply is
 * saved (ticket #407): the proposal as saved on the reply — pending,
 * or invalid with the problem the check named. `proposalId` and
 * `messageId` are null when the save failed; the event still goes out
 * so the GM sees what the model proposed.
 */
export interface GmAssistantProposalEvent {
  type: "proposal";
  proposalId: string | null;
  messageId: string | null;
  kind: string;
  state: "pending" | "invalid";
  /** The checked payload, or what the refused call carried. */
  proposal: unknown;
  /** The problem, present exactly when the state is invalid. */
  problem?: string;
}

// -- Sizes -----------------------------------------------------------------

/**
 * Approximate tokens for a character count (ticket #132): four characters
 * per token, rounded up. Both sides use this exact formula, so the panel's
 * size bar and the server's answer agree; exact per-model tokenising is
 * not needed.
 */
export function approximateTokensForChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.ceil(chars / 4);
}

// -- Context references ----------------------------------------------------

/**
 * What the GM lets the assistant read (spec #10): references only, never
 * text. The server builds the actual context from these at request time,
 * reading every row with the caller's JWT, so a reference the GM can no
 * longer read is skipped, never leaked.
 */
export interface AssistantItemReference {
  id: string;
  includeGmParts: boolean;
}

export interface AssistantChannelReference {
  id: string;
  postCount: number;
}

export interface AssistantContextChoice {
  includeOutline: boolean;
  lore: AssistantItemReference[];
  npcs: AssistantItemReference[];
  locations: AssistantItemReference[];
  notes: string[];
  channels: AssistantChannelReference[];
}

/** A context choice with nothing included: the starting point. */
export function emptyAssistantContextChoice(): AssistantContextChoice {
  return {
    includeOutline: false,
    lore: [],
    npcs: [],
    locations: [],
    notes: [],
    channels: [],
  };
}
