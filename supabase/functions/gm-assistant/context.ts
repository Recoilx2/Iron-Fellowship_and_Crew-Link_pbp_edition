/**
 * Building the assistant context text server-side (spec #10, tickets
 * #132, #149): the GM's saved references are turned into the text the
 * model receives, every read through PostgREST with the caller's JWT so
 * the row-level security rules stay the only gate. A reference that reads
 * back nothing is skipped and reported, never leaked; a GM-only part is
 * read only when its toggle is on. Split out of `handler.ts` (ticket
 * #151); the same code sizes `/context-size` and builds the chat
 * context, so the two cannot drift.
 */
import {
  approximateTokensForChars,
  emptyAssistantContextChoice,
  type AssistantChannelReference,
  type AssistantContextChoice,
  type AssistantItemReference,
} from "./protocol.ts";
import type { UpstreamFetch } from "./env.ts";
import type { GmAssistantEnv } from "./env.ts";
import { UUID_PATTERN } from "../_shared/ai/caller.ts";
import { logServerError } from "../_shared/ai/log.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import { yjsBase64ToPlainText } from "./yjsText.ts";
import {
  postSpeakerNames,
  readSpeakerRoster,
  type PostSpeakerContext,
  type SpeakerRoster,
} from "./postSpeakers.ts";

export interface AssistantContextItem {
  key: string;
  label: string;
  chars: number;
  tokens: number;
}

export interface AssistantUnavailableReference {
  key: string;
  reason: string;
}

export interface BuiltAssistantContext {
  /** Sections in checklist order, joined with blank lines for the model. */
  text: string;
  items: AssistantContextItem[];
  totalChars: number;
  totalTokens: number;
  unavailable: AssistantUnavailableReference[];
}

function normalizeItemReference(entry: unknown): AssistantItemReference | null {
  if (!entry || typeof entry !== "object") return null;
  const { id, includeGmParts } = entry as Record<string, unknown>;
  if (typeof id !== "string" || !UUID_PATTERN.test(id)) return null;
  return { id, includeGmParts: includeGmParts === true };
}

function normalizeChannelReference(entry: unknown): AssistantChannelReference | null {
  if (!entry || typeof entry !== "object") return null;
  const { id, postCount } = entry as Record<string, unknown>;
  if (typeof id !== "string" || !UUID_PATTERN.test(id)) return null;
  const count = typeof postCount === "number" && Number.isFinite(postCount)
    ? Math.trunc(postCount)
    : 5;
  return { id, postCount: Math.min(50, Math.max(1, count)) };
}

export function normalizeContextChoice(raw: unknown): AssistantContextChoice {
  const empty = emptyAssistantContextChoice();
  if (!raw || typeof raw !== "object") return empty;
  const record = raw as Record<string, unknown>;
  const listOf = (value: unknown, normalize: (entry: unknown) => { id: string } | null) => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const out: Array<{ id: string }> = [];
    for (const entry of value.slice(0, 100)) {
      const normalized = normalize(entry);
      if (normalized && !seen.has(normalized.id)) {
        seen.add(normalized.id);
        out.push(normalized as { id: string });
      }
    }
    return out;
  };
  return {
    includeOutline: record.includeOutline === true,
    lore: listOf(record.lore, normalizeItemReference) as AssistantItemReference[],
    npcs: listOf(record.npcs, normalizeItemReference) as AssistantItemReference[],
    locations: listOf(record.locations, normalizeItemReference) as AssistantItemReference[],
    notes: (Array.isArray(record.notes) ? record.notes : [])
      .filter((id): id is string => typeof id === "string" && UUID_PATTERN.test(id))
      .filter((id, index, all) => all.indexOf(id) === index)
      .slice(0, 100),
    channels: listOf(record.channels, normalizeChannelReference) as AssistantChannelReference[],
  };
}

export async function readSavedContext(
  env: GmAssistantEnv,
  callerToken: string,
  userId: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<AssistantContextChoice> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `assistant_settings?campaign_id=eq.${encodeURIComponent(campaignId)}&gm_id=eq.${encodeURIComponent(userId)}&select=context`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) {
    return normalizeContextChoice(null);
  }
  return normalizeContextChoice((rows[0] as { context?: unknown }).context);
}

function pushSection(
  sections: Array<{ key: string; label: string; text: string }>,
  key: string,
  label: string,
  lines: Array<string | null | undefined>,
): void {
  const text = lines.filter((line): line is string => typeof line === "string" && line.trim().length > 0).join("\n").trim();
  if (!text) return;
  sections.push({ key, label, text: `${label}\n${text}` });
}

function gmDetailLines(details: Record<string, unknown>, fields: Array<{ column: string; label: string }>): string[] {
  const lines: string[] = [];
  for (const { column, label } of fields) {
    const value = details[column];
    if (typeof value === "string" && value.trim()) {
      lines.push(`${label}: ${value.trim()}`);
    } else if (value && typeof value === "object" && Object.keys(value).length > 0) {
      lines.push(`${label}: ${JSON.stringify(value)}`);
    }
  }
  return lines;
}

/**
 * A location's GM details live in two homes: a playset copies the
 * descriptor, trouble and features into columns, and the location form
 * saves every edit under `fields` only, leaving the columns stale. Read
 * them as the form does (`locationGMDetailsRowToDocument` in
 * `src/api-calls/world/locations/_getRef.ts`): a key present under
 * `fields` wins over its column, even when cleared. The three keys come
 * out as their own entries; the rest of `fields` stays together.
 */
function locationGmDetailsForContext(details: Record<string, unknown>): Record<string, unknown> {
  const columns: Record<string, unknown> = {
    descriptor: details.descriptor,
    trouble: details.trouble,
    locationFeatures: details.location_features,
  };
  const stored =
    details.fields && typeof details.fields === "object"
      ? (details.fields as Record<string, unknown>)
      : {};
  const merged: Record<string, unknown> = { ...columns, ...stored };
  const { descriptor, trouble, locationFeatures, ...rest } = merged;
  return { descriptor, trouble, locationFeatures, fields: rest };
}

/**
 * Builds the assistant context text from the GM's saved references, every
 * read through PostgREST with the caller's JWT so the access rules decide.
 * A reference that reads back nothing (deleted, or a direct message the
 * caller is not in) is skipped and reported in `unavailable`, never
 * leaked; a GM-only part is read only when its toggle is on. World entries
 * must belong to the campaign's own world (a campaign with no world has
 * none, so world references are ignored) and channels to the campaign,
 * otherwise they read as unavailable too.
 */
export async function buildAssistantContext(
  env: GmAssistantEnv,
  callerToken: string,
  userId: string,
  campaignId: string,
  choice: AssistantContextChoice,
  fetchImpl: UpstreamFetch,
): Promise<BuiltAssistantContext> {
  void userId;
  const sections: Array<{ key: string; label: string; text: string }> = [];
  const unavailable: AssistantUnavailableReference[] = [];

  const readRows = async (path: string): Promise<Array<Record<string, unknown>>> => {
    const { status, rows } = await postgrest(env, callerToken, path, fetchImpl);
    return status === 200 ? rows : [];
  };

  // Reads the saved copy. The note server persists a document to that
  // copy with a delay of up to 10 seconds after an edit, so the
  // assistant may see note text that old (spec #424).
  const readNoteText = async (contentsTable: string, noteId: string): Promise<string> => {
    const rows = await readRows(
      `${contentsTable}?note_id=eq.${encodeURIComponent(noteId)}&select=content`,
    );
    const content = (rows[0] as { content?: unknown } | undefined)?.content;
    return yjsBase64ToPlainText(typeof content === "string" ? content : null);
  };

  // A failed campaign read is treated as "no world" (fail closed: no world
  // item can be resolved), but it is not silent: the log line carries a
  // reference, so an operator can find why world references went missing.
  const campaignRead = await postgrest(
    env,
    callerToken,
    `campaigns?id=eq.${encodeURIComponent(campaignId)}&select=world_id`,
    fetchImpl,
  );
  if (campaignRead.status !== 200) {
    logServerError(
      "WORLD_READ_FAILED",
      "campaigns read failed; world references are skipped",
      { status: campaignRead.status },
    );
  }
  const worldId = (campaignRead.rows[0] as { world_id?: unknown } | undefined)?.world_id;
  const campaignWorldId = typeof worldId === "string" && UUID_PATTERN.test(worldId) ? worldId : null;

  /**
   * The one place a world item is looked up, so chat and `/context-size`
   * (both built here) cannot drift. A campaign with no world has no world
   * items: nothing is queried. Otherwise the read is filtered to the
   * campaign's own world and the row is checked again.
   */
  const readWorldItem = async (
    table: "world_lore" | "world_npcs" | "world_locations",
    id: string,
    columns: string,
  ): Promise<Record<string, unknown> | null> => {
    if (!campaignWorldId) return null;
    const rows = await readRows(
      `${table}?id=eq.${encodeURIComponent(id)}&world_id=eq.${encodeURIComponent(campaignWorldId)}&select=id,${columns},world_id`,
    );
    const row = rows[0];
    if (!row || typeof row.id !== "string" || row.world_id !== campaignWorldId) return null;
    return row;
  };

  if (choice.includeOutline) {
    const outlineRows = await readRows(
      `campaign_notes?campaign_id=eq.${encodeURIComponent(campaignId)}&kind=eq.outline&select=id,title`,
    );
    const outline = outlineRows[0] as { id?: unknown; title?: unknown } | undefined;
    if (outline && typeof outline.id === "string") {
      const text = await readNoteText("campaign_note_contents", outline.id);
      pushSection(sections, "outline", "Campaign outline", [text || null]);
      if (sections.at(-1)?.key !== "outline") {
        unavailable.push({ key: "outline", reason: "empty" });
      }
    } else {
      unavailable.push({ key: "outline", reason: "not found" });
    }
  }

  const readWorldItemNotes = async (
    kind: "lore" | "npc" | "location",
    itemId: string,
    includeGmParts: boolean,
  ): Promise<{ publicText: string; gmText: string }> => {
    const column = kind === "lore" ? "lore_id" : kind === "npc" ? "npc_id" : "location_id";
    const noteRows = await readRows(
      `world_notes?${column}=eq.${encodeURIComponent(itemId)}&select=id,gm_only`,
    );
    let publicText = "";
    let gmText = "";
    for (const note of noteRows) {
      if (typeof note.id !== "string") continue;
      const text = await readNoteText("world_note_contents", note.id);
      if (!text) continue;
      if (note.gm_only === true) {
        if (includeGmParts) gmText += (gmText ? "\n" : "") + text;
      } else {
        publicText += (publicText ? "\n" : "") + text;
      }
    }
    return { publicText, gmText };
  };

  // Who spoke each post is named by the shared speaker module (#132 wrote
  // it here; #406's recent-posts tool reads it too). The roster is read once
  // per turn and remembered; each channel's posts then read only the voices
  // they used.
  const speakerContext: PostSpeakerContext = {
    env,
    callerToken,
    campaignId,
    worldId: campaignWorldId,
    fetchImpl,
  };
  let roster: SpeakerRoster | null = null;
  const readSpeakerNames = async (posts: Array<Record<string, unknown>>) => {
    roster ??= await readSpeakerRoster(speakerContext);
    return postSpeakerNames(speakerContext, posts, roster);
  };

  for (const ref of choice.lore) {
    const row = (await readWorldItem("world_lore", ref.id, "name,tags")) as { name?: unknown; tags?: unknown } | null;
    if (!row) {
      unavailable.push({ key: `lore:${ref.id}`, reason: "not found" });
      continue;
    }
    const { publicText, gmText } = await readWorldItemNotes("lore", ref.id, ref.includeGmParts);
    const tags = Array.isArray(row.tags) ? row.tags.filter((tag): tag is string => typeof tag === "string") : [];
    pushSection(sections, `lore:${ref.id}`, `Lore: ${typeof row.name === "string" ? row.name : "Untitled"}`, [
      tags.length > 0 ? `Tags: ${tags.join(", ")}` : null,
      publicText || null,
      gmText ? `GM-only:\n${gmText}` : null,
    ]);
    if (sections.at(-1)?.key !== `lore:${ref.id}`) {
      unavailable.push({ key: `lore:${ref.id}`, reason: "empty" });
    }
  }

  for (const ref of choice.npcs) {
    // The NPC's recorded voice (#360, #403) rides along as its own line,
    // so the model writes that NPC's lines in that voice; an NPC with no
    // voice adds no line at all (pushSection drops empty lines).
    const row = (await readWorldItem("world_npcs", ref.id, "name,voice")) as { name?: unknown; voice?: unknown } | null;
    if (!row) {
      unavailable.push({ key: `npc:${ref.id}`, reason: "not found" });
      continue;
    }
    const details = ref.includeGmParts
      ? ((await readRows(`world_npc_gm_details?npc_id=eq.${encodeURIComponent(ref.id)}&select=goal,role,descriptor,disposition,activity,first_look,revealed_aspect`))[0] as Record<string, unknown> | undefined)
      : undefined;
    const { publicText, gmText } = await readWorldItemNotes("npc", ref.id, ref.includeGmParts);
    pushSection(sections, `npc:${ref.id}`, `NPC: ${typeof row.name === "string" ? row.name : "Untitled"}`, [
      typeof row.voice === "string" && row.voice.trim() ? `Voice: ${row.voice.trim()}` : null,
      ...(details
        ? gmDetailLines(details, [
            { column: "role", label: "Role" },
            { column: "descriptor", label: "Descriptor" },
            { column: "goal", label: "Goal" },
            { column: "disposition", label: "Disposition" },
            { column: "activity", label: "Activity" },
            { column: "first_look", label: "First look" },
            { column: "revealed_aspect", label: "Revealed aspect" },
          ])
        : []),
      publicText || null,
      gmText ? `GM-only notes:\n${gmText}` : null,
    ]);
    if (sections.at(-1)?.key !== `npc:${ref.id}`) {
      unavailable.push({ key: `npc:${ref.id}`, reason: "empty" });
    }
  }

  for (const ref of choice.locations) {
    const row = (await readWorldItem("world_locations", ref.id, "name")) as { name?: unknown } | null;
    if (!row) {
      unavailable.push({ key: `location:${ref.id}`, reason: "not found" });
      continue;
    }
    const details = ref.includeGmParts
      ? ((await readRows(`world_location_gm_details?location_id=eq.${encodeURIComponent(ref.id)}&select=fields,descriptor,trouble,location_features`))[0] as Record<string, unknown> | undefined)
      : undefined;
    const { publicText, gmText } = await readWorldItemNotes("location", ref.id, ref.includeGmParts);
    pushSection(sections, `location:${ref.id}`, `Location: ${typeof row.name === "string" ? row.name : "Untitled"}`, [
      ...(details
        ? gmDetailLines(locationGmDetailsForContext(details), [
            { column: "descriptor", label: "Descriptor" },
            { column: "trouble", label: "Trouble" },
            { column: "locationFeatures", label: "Features" },
            { column: "fields", label: "Details" },
          ])
        : []),
      publicText || null,
      gmText ? `GM-only notes:\n${gmText}` : null,
    ]);
    if (sections.at(-1)?.key !== `location:${ref.id}`) {
      unavailable.push({ key: `location:${ref.id}`, reason: "empty" });
    }
  }

  for (const noteId of choice.notes) {
    const rows = await readRows(
      `campaign_notes?id=eq.${encodeURIComponent(noteId)}&campaign_id=eq.${encodeURIComponent(campaignId)}&select=id,title`,
    );
    const row = rows[0] as { id?: unknown; title?: unknown } | undefined;
    if (!row || typeof row.id !== "string") {
      unavailable.push({ key: `note:${noteId}`, reason: "not found" });
      continue;
    }
    const text = await readNoteText("campaign_note_contents", noteId);
    pushSection(sections, `note:${noteId}`, `Note: ${typeof row.title === "string" && row.title.trim() ? row.title.trim() : "Untitled"}`, [
      text || null,
    ]);
    if (sections.at(-1)?.key !== `note:${noteId}`) {
      unavailable.push({ key: `note:${noteId}`, reason: "empty" });
    }
  }

  for (const ref of choice.channels) {
    const rows = await readRows(
      `chat_channels?id=eq.${encodeURIComponent(ref.id)}&select=id,name,campaign_id`,
    );
    const row = rows[0] as { id?: unknown; name?: unknown; campaign_id?: unknown } | undefined;
    if (!row || typeof row.id !== "string" || row.campaign_id !== campaignId) {
      unavailable.push({ key: `channel:${ref.id}`, reason: "not found" });
      continue;
    }
    const posts = await readRows(
      `chat_posts?channel_id=eq.${encodeURIComponent(ref.id)}&select=text,created_at,author_id,speaker_character_id,speaker_npc_id&order=created_at.desc&limit=${ref.postCount}`,
    );
    const readable = posts.filter(
      (post) => typeof post.text === "string" && (post.text as string).trim().length > 0,
    );
    const names = await readSpeakerNames(readable);
    const lines = readable
      .map((post) => `${names.speakerOf(post)}: ${(post.text as string).trim()}`)
      .reverse();
    if (lines.length === 0) {
      unavailable.push({ key: `channel:${ref.id}`, reason: "empty" });
      continue;
    }
    pushSection(
      sections,
      `channel:${ref.id}`,
      `Channel: ${typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Untitled"} (last ${lines.length})`,
      lines,
    );
  }

  const items: AssistantContextItem[] = sections.map((section) => ({
    key: section.key,
    label: section.label.split("\n")[0],
    chars: section.text.length,
    tokens: approximateTokensForChars(section.text.length),
  }));
  const totalChars = items.reduce((sum, item) => sum + item.chars, 0);
  return {
    text: sections.map((section) => section.text).join("\n\n"),
    items,
    totalChars,
    totalTokens: approximateTokensForChars(totalChars),
    unavailable,
  };
}
