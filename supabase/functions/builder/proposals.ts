/**
 * Builder proposals from model tool calls (spec #248, ticket #319,
 * decision #309): the `propose_change` tool the builder offers the
 * model, gathering its streamed `tool_calls` pieces into whole calls,
 * and checking each call against the ruleset's current content with
 * the shared change module before it is shown anywhere.
 *
 * Checking is `applyChange` over the creator-checked ruleset row this
 * turn already read — content and settings beside it — with the
 * server's structural check as its validator: the sections the change
 * module traverses must be objects. That is deliberately lighter than
 * the browser's full Datasworn schema check, which runs before a card
 * is appliable (#329); what this check owns is the structural refusals
 * (a missing category or object, a duplicate add, a malformed change)
 * the change module already names. Nothing here throws: a call whose
 * arguments are empty, not JSON, not a change object, or refused by
 * the change module is an invalid proposal naming its problem, because
 * the model's arguments are never trusted.
 *
 * The playset target's `propose_playset_item` calls (#378, #393) are
 * checked the same way below, against the shared playset proposal
 * shape check (its random table rows with the shared range check)
 * instead of a change applied to content.
 *
 * Only proposal tool calls are proposals; any other tool call is
 * ignored here (`read_document` is the chat loop's to run, in
 * `documents.ts`).
 */
import {
  applyChange,
  type RulesetChange,
  type RulesetContent,
  type RulesetContentValidator,
  type RulesetSettings,
} from "../shared/rulesetChanges.ts";
import {
  PLAYSET_LOCATION_GM_DETAILS_FIELDS,
  PLAYSET_NPC_GM_DETAILS_FIELDS,
  checkPlaysetProposal,
  type PlaysetProposal,
} from "../shared/playsetProposals.ts";
import type { UpstreamToolCallDelta } from "../_shared/ai/streaming.ts";
import type { UpstreamToolDefinition } from "../_shared/ai/upstream.ts";
import {
  PROPOSE_CHANGE_TOOL_NAME,
  PROPOSE_PLAYSET_ITEM_TOOL_NAME,
} from "./protocol.ts";

/** One gathered tool call: its pieces joined, in first-piece order. */
export interface AssembledToolCall {
  index: number;
  id: string | null;
  name: string;
  /** The joined arguments text, exactly as the model sent it. */
  arguments: string;
}

/**
 * Joins streamed tool-call pieces into whole calls, ordered by the
 * pieces' index. Name and arguments pieces are fragments and are
 * concatenated in arrival order (a provider sends the name in the
 * call's first piece); the id is the first one sent.
 */
export function assembleToolCalls(
  pieces: readonly UpstreamToolCallDelta[],
): AssembledToolCall[] {
  const byIndex = new Map<number, AssembledToolCall>();
  for (const piece of pieces) {
    let call = byIndex.get(piece.index);
    if (!call) {
      call = { index: piece.index, id: null, name: "", arguments: "" };
      byIndex.set(piece.index, call);
    }
    if (call.id === null && piece.id) call.id = piece.id;
    if (piece.name) call.name += piece.name;
    if (piece.arguments) call.arguments += piece.arguments;
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

/**
 * The server's structural check over a ruleset package (the validator
 * `applyChange` runs on its result): "" when the content is a package
 * whose changeable sections are objects, else the first problem.
 * Sections the change module never traverses are not judged here.
 */
export const structuralRulesetContentCheck: RulesetContentValidator = (
  content,
) => {
  if (!isRecord(content)) {
    return "ruleset content must be an object";
  }
  for (const section of ["moves", "oracles", "assets"]) {
    const value = content[section];
    if (value !== undefined && !isRecord(value)) {
      return `ruleset content ${section} must be an object`;
    }
  }
  const rules = content.rules;
  if (rules !== undefined) {
    if (!isRecord(rules)) {
      return "ruleset content rules must be an object";
    }
    for (const section of ["stats", "condition_meters"]) {
      const value = rules[section];
      if (value !== undefined && !isRecord(value)) {
        return `ruleset content rules ${section} must be an object`;
      }
    }
  }
  return "";
};

/** A checked `propose_change` call: pending when valid, else invalid. */
export type CheckedProposal =
  | { state: "pending"; change: RulesetChange }
  | { state: "invalid"; change: unknown; problem: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

/**
 * Checks one `propose_change` call's arguments against the ruleset's
 * current content and settings. What the call carried rides along
 * either way — the parsed arguments, or the raw text when they were
 * empty or not JSON — so an invalid proposal keeps what was refused
 * beside the problem its check named.
 */
export function checkProposalArguments(
  rawArguments: string,
  content: unknown,
  settings: unknown,
): CheckedProposal {
  if (!rawArguments.trim()) {
    return {
      state: "invalid",
      change: rawArguments,
      problem: "the propose_change tool call had no arguments",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return {
      state: "invalid",
      change: rawArguments,
      problem: "the propose_change tool call arguments were not valid JSON",
    };
  }
  if (!isRecord(parsed)) {
    return {
      state: "invalid",
      change: parsed,
      problem: "the propose_change tool call arguments must be a change object",
    };
  }
  const result = applyChange(
    {
      content: content as RulesetContent,
      settings: settings as RulesetSettings,
    },
    parsed as RulesetChange,
    structuralRulesetContentCheck,
  );
  if ("refused" in result) {
    return { state: "invalid", change: parsed, problem: result.refused };
  }
  return { state: "pending", change: parsed as RulesetChange };
}

/** A checked `propose_playset_item` call: pending when valid, else invalid. */
export type CheckedPlaysetProposal =
  | { state: "pending"; change: PlaysetProposal }
  | { state: "invalid"; change: unknown; problem: string };

/**
 * Checks one `propose_playset_item` call's arguments (#378, #393) with the
 * shared shape check, as `checkProposalArguments` checks a ruleset
 * change: what the call carried rides along either way — the parsed
 * arguments, or the raw text when they were empty or not JSON — so an
 * invalid proposal keeps what was refused beside the problem named.
 */
export function checkPlaysetProposalArguments(
  rawArguments: string,
): CheckedPlaysetProposal {
  if (!rawArguments.trim()) {
    return {
      state: "invalid",
      change: rawArguments,
      problem: "the propose_playset_item tool call had no arguments",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return {
      state: "invalid",
      change: rawArguments,
      problem:
        "the propose_playset_item tool call arguments were not valid JSON",
    };
  }
  if (!isRecord(parsed)) {
    return {
      state: "invalid",
      change: parsed,
      problem:
        "the propose_playset_item tool call arguments must be a playset item object",
    };
  }
  const result = checkPlaysetProposal(parsed);
  if (!result.ok) {
    return { state: "invalid", change: parsed, problem: result.problem };
  }
  return { state: "pending", change: result.proposal };
}

/**
 * The `propose_change` tool offered to the model: one call proposes one
 * ruleset change, its arguments the change itself. The description
 * carries the change module's naming (target, parent, full replacement
 * object, setting value) because the model sees nothing else of it;
 * the server re-checks every argument regardless.
 */
export const PROPOSE_CHANGE_TOOL: UpstreamToolDefinition = {
  name: PROPOSE_CHANGE_TOOL_NAME,
  description:
    "Propose one change to the ruleset. The creator sees the proposal " +
    "as a card and decides whether to apply it; proposing a change " +
    "changes nothing itself. Call once per change.",
  parameters: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["move", "oracle-table", "asset", "stat", "meter", "setting"],
        description:
          "What the change is of: a move, an oracle table or an asset " +
          "in a collection; a stat or condition meter in the rules " +
          "section; or a ruleset setting beside the content.",
      },
      operation: {
        type: "string",
        enum: ["add", "edit", "remove"],
        description: "Add, edit or remove the target.",
      },
      targetId: {
        type: "string",
        description:
          "The Datasworn _id of a move, oracle table or asset; the " +
          "dictionary key in rules.stats or rules.condition_meters " +
          "for a stat or condition meter; the setting's name for a setting.",
      },
      parentId: {
        type: "string",
        description:
          "Only for a move, oracle table or asset: the _id of the " +
          "category or collection holding it (from the ruleset summary).",
      },
      object: {
        type: "object",
        description:
          "For adding or editing a move, oracle table, asset, stat or " +
          "condition meter: the full replacement object. For the named " +
          "collections its _id must equal targetId.",
      },
      value: {
        description:
          "For adding or editing a setting: the setting's new value, " +
          "of the type its summary line names.",
      },
    },
    required: ["kind", "operation", "targetId"],
  },
};

/** Joins field names for a sentence: "a, b and c". */
function joinFieldNames(fields: readonly string[]): string {
  if (fields.length <= 1) return fields.join("");
  return `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
}

/**
 * The `gmDetails` schema's properties (#679): exactly the union of the
 * NPC and location GM detail field names the shared check accepts,
 * read from the same lists (`PLAYSET_NPC_GM_DETAILS_FIELDS` and
 * `PLAYSET_LOCATION_GM_DETAILS_FIELDS`) so the tool and the check
 * cannot drift into different names. Every field is text beside
 * `fields`, a location's text-by-text object.
 */
const GM_DETAILS_PROPERTIES: Record<string, unknown> = {};
for (const field of new Set([
  ...PLAYSET_NPC_GM_DETAILS_FIELDS,
  ...PLAYSET_LOCATION_GM_DETAILS_FIELDS,
])) {
  GM_DETAILS_PROPERTIES[field] =
    field === "fields"
      ? {
          type: "object",
          description:
            "Only for a location: a text-by-text object of further " +
            "location details, each entry's text beside its key.",
          additionalProperties: { type: "string" },
        }
      : { type: "string" };
}

/**
 * The `propose_playset_item` tool offered to the model for a playset
 * target (#378, #393): one call proposes one NPC, location, lore
 * entry, random table, plot step or introduction, its arguments the
 * item itself. The description carries the shared shape's naming
 * (kind, name, voice, gmDetails, Markdown notes, a random table's
 * dieSize and rows, a plot step's title, summary and details, an
 * introduction's text) because the model sees nothing else of it;
 * the server re-checks every argument with the shared check
 * regardless. The GM details fields each kind carries are named
 * here because the model has no other sight of them.
 */
export const PROPOSE_PLAYSET_ITEM_TOOL: UpstreamToolDefinition = {
  name: PROPOSE_PLAYSET_ITEM_TOOL_NAME,
  description:
    "Propose one item for the playset. The creator sees the proposal " +
    "as a card and decides whether to apply it; proposing an item " +
    "changes nothing itself. Call once per item.",
  parameters: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["npc", "location", "lore", "random-table", "plot-step", "introduction"],
        description:
          "What the item is: an npc, a location, a lore entry, a " +
          "random table, a plot step or the introduction.",
      },
      name: {
        type: "string",
        description:
          "The item's name. Every npc, location, lore entry and " +
          "random table must have one; a plot step names itself by " +
          "its title instead, and an introduction has no name.",
      },
      voice: {
        type: "string",
        description:
          "Only for an npc: how they talk — their voice, in a phrase " +
          "or a few sentences.",
      },
      gmDetails: {
        type: "object",
        description:
          "Only for an npc or a location: the item's GM details, " +
          "under the exact field names declared here. An npc's " +
          `${joinFieldNames(PLAYSET_NPC_GM_DETAILS_FIELDS)}. ` +
          "A location's " +
          `${joinFieldNames(PLAYSET_LOCATION_GM_DETAILS_FIELDS)} ` +
          "(fields is a text-by-text object). A lore entry, a random " +
          "table, a plot step and an introduction have no GM details.",
        properties: GM_DETAILS_PROPERTIES,
        additionalProperties: false,
      },
      notes: {
        type: "object",
        description:
          "The item's Markdown notes: public (everyone who can read " +
          "the item) and gmOnly (the GM only), each Markdown text. " +
          "A random table, a plot step and an introduction have no " +
          "notes.",
        properties: {
          public: { type: "string", description: "The public note, Markdown." },
          gmOnly: {
            type: "string",
            description: "The GM-only note, Markdown.",
          },
        },
      },
      dieSize: {
        type: "number",
        description:
          "Only for a random table: the die's size (6 for a d6, 20 " +
          "for a d20); leave it unset for the default d100.",
      },
      rows: {
        type: "array",
        description:
          "Only for a random table, and required there: its rows " +
          "in order, each a roll range (low and high, whole numbers) " +
          "and its result text. The ranges must cover every face " +
          "of the die exactly once, with no gap and no overlap.",
        items: {
          type: "object",
          properties: {
            low: {
              type: "number",
              description: "The lowest roll in this row's range.",
            },
            high: {
              type: "number",
              description: "The highest roll in this row's range.",
            },
            result: {
              type: "string",
              description: "The result text this range gives.",
            },
          },
          required: ["low", "high", "result"],
        },
      },
      title: {
        type: "string",
        description:
          "Only for a plot step, and required there: the step's " +
          "title.",
      },
      summary: {
        type: "string",
        description:
          "Only for a plot step: a short summary of the step, " +
          "readable by everyone who can read the step.",
      },
      details: {
        type: "string",
        description:
          "Only for a plot step: the step's GM-only details.",
      },
      introduction: {
        type: "string",
        description:
          "Only for an introduction, and required there: the " +
          "introduction text, Markdown, replacing the playset's " +
          "current introduction.",
      },
      mapBackgroundImageFilename: {
        type: "string",
        description:
          "Only for a location: the file name of one of the images " +
          "uploaded to the playset, listed in the playset summary, " +
          "to use as the location's map background.",
      },
    },
    required: ["kind"],
  },
};
