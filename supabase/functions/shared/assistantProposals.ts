/**
 * GM assistant proposals as pure shape checks (ticket #407, spec #251):
 * the one item the assistant proposes with its `propose_campaign_item`
 * tool, checked before the proposal is shown anywhere.
 *
 * One shared source for the browser and the functions server, which is
 * why this file pulls in nothing outside the shared folder: the server
 * runs with web-standard APIs only and no npm packages. The GM
 * assistant server checks every tool call with `checkAssistantProposal`
 * before saving it pending (or invalid, naming its problem); the
 * proposal cards read a saved proposal field for field through the same
 * check, so a proposal the server saved pending is a proposal the card
 * can read.
 *
 * The shape, per kind:
 * - `npc`: `name` and `voice` (how they talk), both non-blank text. A
 *   new NPC comes with a voice so NPCs stay consistent (spec #251,
 *   user story 4); a proposal without one is invalid.
 *
 * Fields a kind does not name are ignored, not refused: later tickets
 * (#408's locations, lore and notes, #412's auto mark) extend the
 * payload, and a saved proposal is never re-refused by a check that
 * has moved on.
 *
 * Whether the campaign has a linked world an NPC can be created in is
 * not this check's call: it needs the campaign row, so the server's
 * proposal tools module checks it beside this shape check.
 *
 * Nothing here throws: a non-object, an unknown kind, a missing or
 * blank name or voice, and a field of the wrong shape are refusals
 * naming the problem, because the server side checks a model's
 * tool-call arguments, which are never trusted.
 */

export type AssistantProposalKind = "npc";

/** A proposed new NPC (#407): a name and how they talk. */
export interface AssistantNPCProposal {
  kind: "npc";
  name: string;
  voice: string;
}

/** One checked GM assistant proposal: the item the model proposed. */
export type AssistantProposal = AssistantNPCProposal;

/** The shape check's verdict: sound, or the first problem named. */
export type AssistantProposalCheck =
  | { ok: true; proposal: AssistantProposal }
  | { problem: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/** The problem with one required text field, or null when it holds. */
function requiredTextProblem(
  kind: AssistantProposalKind,
  field: "name" | "voice",
  value: unknown,
): string | null {
  const article = "an";
  if (!isText(value) || !value.trim()) {
    return `${article} ${kind} proposal must have a ${field}`;
  }
  return null;
}

/**
 * Checks one proposed item's shape. Returns the proposal as checked,
 * or the first problem found — a non-object, an unknown kind, a
 * missing or blank name or voice, or a field of the wrong shape. The
 * value is never mutated or trusted beyond the fields named here.
 */
export function checkAssistantProposal(
  value: unknown,
): AssistantProposalCheck {
  if (!isRecord(value)) {
    return { problem: "a proposal must be an object" };
  }
  const kind = value.kind;
  if (kind !== "npc") {
    return { problem: `unknown proposal kind ${String(kind)}` };
  }
  const name = requiredTextProblem(kind, "name", value.name);
  if (name) return { problem: name };
  const voice = requiredTextProblem(kind, "voice", value.voice);
  if (voice) return { problem: voice };
  return { ok: true, proposal: value as unknown as AssistantProposal };
}
