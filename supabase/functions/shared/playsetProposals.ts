/**
 * Playset proposals as pure shape checks (ticket #378, spec #250):
 * the one NPC, location or lore entry the builder for a playset
 * proposes with its `propose_playset_item` tool, checked before the
 * proposal is shown anywhere.
 *
 * One shared source for the browser and the functions server, which
 * is why this file pulls in nothing outside itself: the server runs
 * with web-standard APIs only and no npm packages. The builder server
 * checks every tool call with `checkPlaysetProposal` before saving it
 * pending (or invalid, naming its problem); the proposal cards and
 * the edit form (#379, #381) validate with the same check, so a
 * proposal the server saved pending is a proposal the card can read,
 * field for field.
 *
 * The shape, per kind — every kind names the item:
 * - `npc`: `name`, an optional `voice` (how they talk) text, optional
 *   `gmDetails` (the playset NPC GM details fields), and optional
 *   Markdown `notes` (`public`, `gmOnly`).
 * - `location`: `name`, optional `gmDetails` (the playset location
 *   GM details fields, `fields` among them a text-by-text record),
 *   and optional Markdown `notes`.
 * - `lore`: `name` and optional Markdown `notes`; a lore entry has
 *   no GM details of its own.
 *
 * Nothing here throws: a non-object, an unknown kind, a missing or
 * blank name, and every field of the wrong shape are refusals naming
 * the problem, because the server side checks a model's tool-call
 * arguments, which are never trusted.
 */

export type PlaysetProposalKind = "npc" | "location" | "lore";

/** The GM details an NPC proposal may carry (#364's fields, camelCase). */
export interface PlaysetNPCGMDetailsProposal {
  goal?: string;
  role?: string;
  descriptor?: string;
  disposition?: string;
  activity?: string;
  firstLook?: string;
  revealedAspect?: string;
}

/** The GM details a location proposal may carry (#363's fields, camelCase). */
export interface PlaysetLocationGMDetailsProposal {
  fields?: Record<string, string>;
  descriptor?: string;
  trouble?: string;
  locationFeatures?: string;
}

/** Markdown notes, public and GM-only (one note each, as stored). */
export interface PlaysetProposalNotes {
  public?: string;
  gmOnly?: string;
}

export interface PlaysetNPCProposal {
  kind: "npc";
  name: string;
  voice?: string;
  gmDetails?: PlaysetNPCGMDetailsProposal;
  notes?: PlaysetProposalNotes;
}

export interface PlaysetLocationProposal {
  kind: "location";
  name: string;
  gmDetails?: PlaysetLocationGMDetailsProposal;
  notes?: PlaysetProposalNotes;
}

export interface PlaysetLoreProposal {
  kind: "lore";
  name: string;
  notes?: PlaysetProposalNotes;
}

/** One checked playset proposal: the item the model proposed. */
export type PlaysetProposal =
  | PlaysetNPCProposal
  | PlaysetLocationProposal
  | PlaysetLoreProposal;

/** The shape check's verdict: sound, or the first problem named. */
export type PlaysetProposalCheck =
  | { ok: true; proposal: PlaysetProposal }
  | { problem: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/** The `voice` problem, or null when it is absent or text. */
function voiceProblem(value: unknown): string | null {
  if (value === undefined || isText(value)) return null;
  return "an NPC proposal's voice must be text";
}

/**
 * The notes problem, or null: notes are an optional object whose
 * `public` and `gmOnly` members, when carried, are Markdown text.
 */
function notesProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isRecord(value)) return "a proposal's notes must be an object";
  for (const field of Object.keys(value)) {
    if (field !== "public" && field !== "gmOnly") {
      return `a proposal's notes have no ${field} note`;
    }
    if (!isText(value[field])) {
      return `a proposal's ${field} note must be text`;
    }
  }
  return null;
}

/** The GM details problem for one kind, or null when the shape holds. */
function gmDetailsProblem(
  kind: PlaysetProposalKind,
  value: unknown,
): string | null {
  if (value === undefined) return null;
  if (kind === "lore") {
    return "a lore proposal has no gmDetails";
  }
  if (!isRecord(value)) return "a proposal's gmDetails must be an object";
  const allowed: Record<string, readonly string[]> = {
    npc: [
      "goal",
      "role",
      "descriptor",
      "disposition",
      "activity",
      "firstLook",
      "revealedAspect",
    ],
    location: ["fields", "descriptor", "trouble", "locationFeatures"],
  };
  for (const [field, fieldValue] of Object.entries(value)) {
    if (!allowed[kind].includes(field)) {
      return `a ${kind} proposal's gmDetails have no ${field} field`;
    }
    if (field === "fields") {
      if (!isRecord(fieldValue)) {
        return "a location proposal's gmDetails fields must be an object";
      }
      for (const [entryKey, entryValue] of Object.entries(fieldValue)) {
        if (!isText(entryValue)) {
          return `a location proposal's gmDetails fields entry ${entryKey} must be text`;
        }
      }
    } else if (!isText(fieldValue)) {
      return `a proposal's gmDetails ${field} must be text`;
    }
  }
  return null;
}

/**
 * Checks one proposed playset item's shape. Returns the proposal as
 * checked, or the first problem found — a non-object, an unknown
 * kind, a missing or blank name, or a field of the wrong shape (a
 * voice, GM detail or note that is not text, GM details the kind
 * does not carry). The value is never mutated or trusted beyond the
 * fields named here.
 */
export function checkPlaysetProposal(value: unknown): PlaysetProposalCheck {
  if (!isRecord(value)) {
    return { problem: "a playset proposal must be an object" };
  }
  const kind = value.kind;
  if (kind !== "npc" && kind !== "location" && kind !== "lore") {
    return { problem: `unknown playset proposal kind ${String(kind)}` };
  }
  if (!isText(value.name) || !value.name.trim()) {
    return { problem: `a ${kind} proposal must have a name` };
  }
  if (kind === "npc") {
    const voice = voiceProblem(value.voice);
    if (voice) return { problem: voice };
  } else if (value.voice !== undefined) {
    return { problem: `a ${kind} proposal has no voice` };
  }
  const gmDetails = gmDetailsProblem(kind, value.gmDetails);
  if (gmDetails) return { problem: gmDetails };
  const notes = notesProblem(value.notes);
  if (notes) return { problem: notes };
  return { ok: true, proposal: value as unknown as PlaysetProposal };
}
