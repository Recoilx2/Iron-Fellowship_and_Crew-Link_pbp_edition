/**
 * The GM assistant's read tools (tickets #402, #404, #405 and #406, spec
 * #251): the model looks up the campaign's NPCs, locations, lore and
 * notes itself, reads the world's chapters and scenes and random tables,
 * rolls a table's die for prep, searches the campaign's ruleset moves and
 * oracle tables, and reads a channel's recent posts so it can suggest
 * ways to nudge players into the story, in the OpenAI-compatible tools
 * format, through the shared tool loop.
 *
 * Ten tools: `search_campaign` finds items of one kind by name or
 * title, `get_campaign_item` reads one item by kind and id,
 * `get_story` returns the world's chapters in order, each with its
 * scenes in order, each scene with its status and outcome,
 * `get_random_table` lists the world's random tables or
 * reads one table's rows and ranges, `roll_random_table` rolls a
 * table's die and returns the row it lands on (never posted to chat),
 * `search_ruleset` finds ruleset moves and oracle tables by name,
 * `get_ruleset_move` reads one move's text, `get_ruleset_oracle` reads
 * one oracle table's rows and ranges, `roll_ruleset_oracle` rolls
 * an oracle table's die (never posted to chat), and `get_recent_posts`
 * lists this campaign's channels or reads one channel's latest posts,
 * oldest first and capped, named by speaker. Every read goes through
 * PostgREST with the GM's own JWT (never the service role), so
 * row-level security stays the gate, and every read also names this
 * campaign's id (notes, channels) or its linked world's id (NPCs, locations,
 * lore, chapters, scenes, random tables) in its filters: a GM who runs
 * several campaigns gets only this one's items, and an id from another
 * campaign reads as not found. A campaign with no world answers the
 * world kinds with a "no world linked" result; notes still work. The
 * ruleset tools read the campaign's ruleset content (decision #416):
 * built-in and config-file rulesets from the web container, user
 * rulesets from the catalogue table; base ruleset only (decision #417).
 *
 * Later read tools extend `GM_READ_TOOLS`: each entry carries its
 * definition (whose description holds the tool's own guidance, so the
 * system prompt changes only with this ticket) and its handler.
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { UUID_PATTERN } from "../_shared/ai/caller.ts";
import { logServerError } from "../_shared/ai/log.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import type { ToolLoopTool } from "../_shared/ai/toolLoop.ts";
import type { UpstreamToolDefinition } from "../_shared/ai/upstream.ts";
import { checkRanges, readRandomTableRows } from "../shared/randomTableRanges.ts";
import { yjsBase64ToPlainText } from "./yjsText.ts";
import {
  postSpeakerNames,
  readSpeakerRoster,
  type PostSpeakerContext,
} from "./postSpeakers.ts";
import {
  loadCampaignRulesetContent,
  parseDieSize,
  RulesetLoadFailed,
  type RulesetContent,
} from "./rulesetContent.ts";

export const SEARCH_CAMPAIGN_TOOL_NAME = "search_campaign";
export const GET_CAMPAIGN_ITEM_TOOL_NAME = "get_campaign_item";
export const GET_STORY_TOOL_NAME = "get_story";
export const GET_RANDOM_TABLE_TOOL_NAME = "get_random_table";
export const ROLL_RANDOM_TABLE_TOOL_NAME = "roll_random_table";
export const SEARCH_RULESET_TOOL_NAME = "search_ruleset";
export const GET_RULESET_MOVE_TOOL_NAME = "get_ruleset_move";
export const GET_RULESET_ORACLE_TOOL_NAME = "get_ruleset_oracle";
export const ROLL_RULESET_ORACLE_TOOL_NAME = "roll_ruleset_oracle";
export const GET_RECENT_POSTS_TOOL_NAME = "get_recent_posts";

/** The kinds of item the read tools reach. */
const KINDS = ["npc", "location", "lore", "note"] as const;
type Kind = (typeof KINDS)[number];

const SEARCH_DEFAULT_LIMIT = 10;
const SEARCH_MAX_LIMIT = 20;
const QUERY_MAX_CHARS = 100;
/** The most characters of one note's text a result carries. */
const NOTE_TEXT_MAX_CHARS = 8000;

const NO_WORLD_MESSAGE =
  "No world linked to this campaign: NPCs, locations, lore, chapters, " +
  "scenes and random tables are not available. Notes still work.";
const LOOKUP_FAILED_MESSAGE =
  "The lookup failed. Try again, or answer without it.";

/** What a read tool's handler needs: who is asking and where. */
export interface GmReadToolContext {
  env: GmAssistantEnv;
  /** The GM's own access token; every read carries it. */
  callerToken: string;
  fetchImpl: UpstreamFetch;
  /** The campaign this conversation belongs to. */
  campaignId: string;
}

/** One read tool: its model-facing definition and its handler. */
export interface GmReadTool {
  definition: UpstreamToolDefinition;
  /** Runs the call with its raw arguments text, returning the result text. */
  run: (session: GmReadToolSession, args: string) => Promise<string>;
}

/** A turn's context plus its lazily read, remembered world id and ruleset content. */
export interface GmReadToolSession extends GmReadToolContext {
  /** The campaign's linked world id, or null when it has none. */
  worldId: () => Promise<string | null>;
  /** The campaign's ruleset content, or null when it cannot be loaded. */
  rulesetContent: () => Promise<RulesetContent | null>;
}

class ReadFailed extends Error {}

async function readRows(
  session: GmReadToolContext,
  path: string,
): Promise<Array<Record<string, unknown>>> {
  const { status, rows } = await postgrest(
    session.env,
    session.callerToken,
    path,
    session.fetchImpl,
  );
  if (status !== 200) {
    logServerError("READ_TOOL_FAILED", "assistant read tool query failed", {
      status,
    });
    throw new ReadFailed();
  }
  return rows;
}

function parseArgs(args: string): Record<string, unknown> | null {
  if (!args.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(args);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function errorResult(message: string): string {
  return JSON.stringify({ error: message });
}

function kindOf(value: unknown): Kind | null {
  return typeof value === "string" && (KINDS as readonly string[]).includes(value)
    ? (value as Kind)
    : null;
}

const KIND_ERROR = `"kind" must be one of: ${KINDS.join(", ")}.`;

/** Keeps the fields that carry something, so results stay short. */
function present(record: Record<string, unknown> | undefined, columns: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const column of columns) {
    const value = record?.[column];
    if (typeof value === "string") {
      if (value.trim()) out[column] = value.trim();
    } else if (Array.isArray(value)) {
      if (value.length > 0) out[column] = value;
    } else if (value && typeof value === "object") {
      if (Object.keys(value).length > 0) out[column] = value;
    }
  }
  return out;
}

function clip(text: string): string {
  return text.length > NOTE_TEXT_MAX_CHARS
    ? `${text.slice(0, NOTE_TEXT_MAX_CHARS)}\n[cut: the note is longer]`
    : text;
}

// -- search_campaign ---------------------------------------------------------

const WORLD_TABLES = {
  npc: { table: "world_npcs", extra: ["pronouns", "species"] },
  location: { table: "world_locations", extra: ["type"] },
  lore: { table: "world_lore", extra: ["tags"] },
} as const;

/** A name filter value: the typed text, wrapped as a "contains" match. */
function containsPattern(query: string): string {
  // `*` and `%` are the wildcards the caller could smuggle in, `_` and `\`
  // are LIKE's own: strip the first and escape the second.
  const cleaned = query
    .replace(/[*%]/g, "")
    .replace(/[\\_]/g, (character) => `\\${character}`)
    .trim();
  return `*${cleaned}*`;
}

async function runSearch(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const kind = kindOf(parsed.kind);
  if (!kind) return errorResult(KIND_ERROR);
  const query = typeof parsed.query === "string" ? parsed.query.trim().slice(0, QUERY_MAX_CHARS) : "";
  const rawLimit = typeof parsed.limit === "number" && Number.isFinite(parsed.limit) ? Math.trunc(parsed.limit) : SEARCH_DEFAULT_LIMIT;
  const limit = Math.min(SEARCH_MAX_LIMIT, Math.max(1, rawLimit));
  try {
    if (kind === "note") {
      const nameFilter = query ? `&title=ilike.${encodeURIComponent(containsPattern(query))}` : "";
      const rows = await readRows(
        session,
        `campaign_notes?campaign_id=eq.${encodeURIComponent(session.campaignId)}${nameFilter}&select=id,title,shared,kind&order=title.asc&limit=${limit}`,
      );
      return JSON.stringify({
        kind,
        count: rows.length,
        results: rows.map((row) => ({
          id: row.id,
          title: row.title,
          shared: row.shared === true,
          ...(row.kind === "outline" ? { outline: true } : {}),
        })),
      });
    }
    const worldId = await session.worldId();
    if (!worldId) return errorResult(NO_WORLD_MESSAGE);
    const { table, extra } = WORLD_TABLES[kind];
    const nameFilter = query ? `&name=ilike.${encodeURIComponent(containsPattern(query))}` : "";
    const rows = await readRows(
      session,
      `${table}?world_id=eq.${encodeURIComponent(worldId)}${nameFilter}&select=id,name,${extra.join(",")}&order=name.asc&limit=${limit}`,
    );
    return JSON.stringify({
      kind,
      count: rows.length,
      results: rows.map((row) => ({ id: row.id, name: row.name, ...present(row, extra) })),
    });
  } catch (error) {
    if (error instanceof ReadFailed) return errorResult(LOOKUP_FAILED_MESSAGE);
    throw error;
  }
}

// -- get_campaign_item -------------------------------------------------------

/** The text of a note's saved copy, or empty when it has none. */
async function readNoteText(
  session: GmReadToolContext,
  contentsTable: "campaign_note_contents" | "world_note_contents",
  noteId: string,
): Promise<string> {
  const rows = await readRows(
    session,
    `${contentsTable}?note_id=eq.${encodeURIComponent(noteId)}&select=content`,
  );
  const content = rows[0]?.content;
  return clip(yjsBase64ToPlainText(typeof content === "string" ? content : null));
}

/** The text of a world item's notes: shared ones, then GM-only ones. */
async function readWorldItemNotes(
  session: GmReadToolContext,
  worldId: string,
  column: "npc_id" | "location_id" | "lore_id",
  itemId: string,
): Promise<{ notes: string; gmOnlyNotes: string }> {
  const noteRows = await readRows(
    session,
    `world_notes?${column}=eq.${encodeURIComponent(itemId)}&world_id=eq.${encodeURIComponent(worldId)}&select=id,gm_only&order=created_at.asc`,
  );
  const shared: string[] = [];
  const gmOnly: string[] = [];
  for (const note of noteRows) {
    if (typeof note.id !== "string") continue;
    const text = await readNoteText(session, "world_note_contents", note.id);
    if (!text) continue;
    (note.gm_only === true ? gmOnly : shared).push(text);
  }
  return { notes: shared.join("\n"), gmOnlyNotes: gmOnly.join("\n") };
}

const NOT_FOUND = JSON.stringify({ found: false, message: "Not found in this campaign." });

const NPC_COLUMNS = ["pronouns", "species", "voice", "rank", "callsign"] as const;
const NPC_GM_COLUMNS = ["role", "descriptor", "goal", "disposition", "activity", "first_look", "revealed_aspect"] as const;
const LOCATION_COLUMNS = ["type", "fields"] as const;
const LOCATION_GM_COLUMNS = ["descriptor", "trouble", "location_features", "fields"] as const;

async function runGet(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const kind = kindOf(parsed.kind);
  if (!kind) return errorResult(KIND_ERROR);
  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  if (!UUID_PATTERN.test(id)) {
    return errorResult('"id" must be an item id from a search result.');
  }
  try {
    if (kind === "note") {
      const rows = await readRows(
        session,
        `campaign_notes?id=eq.${encodeURIComponent(id)}&campaign_id=eq.${encodeURIComponent(session.campaignId)}&select=id,campaign_id,title,shared,kind`,
      );
      const row = rows[0];
      if (!row || row.id !== id || row.campaign_id !== session.campaignId) return NOT_FOUND;
      return JSON.stringify({
        found: true,
        kind,
        id,
        title: row.title,
        shared: row.shared === true,
        text: await readNoteText(session, "campaign_note_contents", id),
      });
    }
    const worldId = await session.worldId();
    if (!worldId) return errorResult(NO_WORLD_MESSAGE);
    const { table } = WORLD_TABLES[kind];
    const itemColumns =
      kind === "npc" ? NPC_COLUMNS : kind === "location" ? LOCATION_COLUMNS : (["tags"] as const);
    const rows = await readRows(
      session,
      `${table}?id=eq.${encodeURIComponent(id)}&world_id=eq.${encodeURIComponent(worldId)}&select=id,world_id,name,${itemColumns.join(",")}`,
    );
    const row = rows[0];
    if (!row || row.id !== id || row.world_id !== worldId) return NOT_FOUND;

    let gmDetails: Record<string, unknown> | undefined;
    if (kind === "npc") {
      const detailRows = await readRows(
        session,
        `world_npc_gm_details?npc_id=eq.${encodeURIComponent(id)}&select=${NPC_GM_COLUMNS.join(",")}`,
      );
      gmDetails = present(detailRows[0], NPC_GM_COLUMNS);
    } else if (kind === "location") {
      const detailRows = await readRows(
        session,
        `world_location_gm_details?location_id=eq.${encodeURIComponent(id)}&select=${LOCATION_GM_COLUMNS.join(",")}`,
      );
      gmDetails = present(detailRows[0], LOCATION_GM_COLUMNS);
    }
    const { notes, gmOnlyNotes } = await readWorldItemNotes(
      session,
      worldId,
      kind === "npc" ? "npc_id" : kind === "location" ? "location_id" : "lore_id",
      id,
    );
    return JSON.stringify({
      found: true,
      kind,
      id,
      name: row.name,
      details: present(row, itemColumns),
      ...(gmDetails && Object.keys(gmDetails).length > 0 ? { gmOnlyDetails: gmDetails } : {}),
      ...(notes ? { notes } : {}),
      ...(gmOnlyNotes ? { gmOnlyNotes } : {}),
    });
  } catch (error) {
    if (error instanceof ReadFailed) return errorResult(LOOKUP_FAILED_MESSAGE);
    throw error;
  }
}

// -- get_story ----------------------------------------------------------------

async function runGetStory(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  try {
    const worldId = await session.worldId();
    if (!worldId) return errorResult(NO_WORLD_MESSAGE);
    // Both reads carry the GM's token and name this campaign's world,
    // so the GM-only row rules on chapters and scenes decide (#868).
    const chapters = await readRows(
      session,
      `world_chapters?world_id=eq.${encodeURIComponent(worldId)}&select=id,title,summary,sort_order&order=sort_order.asc`,
    );
    const scenes = await readRows(
      session,
      `world_scenes?world_id=eq.${encodeURIComponent(worldId)}&select=chapter_id,title,stakes,intent,status,outcome,outcome_note,sort_order&order=sort_order.asc`,
    );
    const byChapter = new Map<string, Array<Record<string, unknown>>>();
    for (const scene of scenes) {
      if (typeof scene.chapter_id !== "string") continue;
      const owned = byChapter.get(scene.chapter_id) ?? [];
      owned.push(scene);
      byChapter.set(scene.chapter_id, owned);
    }
    return JSON.stringify({
      count: chapters.length,
      chapters: chapters.map((chapter) => ({
        title: chapter.title,
        sort_order: chapter.sort_order,
        ...present(chapter, ["summary"]),
        scenes: (typeof chapter.id === "string" ? byChapter.get(chapter.id) ?? [] : []).map(
          (scene) => ({
            title: scene.title,
            sort_order: scene.sort_order,
            status: typeof scene.status === "string" ? scene.status : "upcoming",
            outcome: typeof scene.outcome === "string" ? scene.outcome : "none",
            ...present(scene, ["stakes", "intent", "outcome_note"]),
          }),
        ),
      })),
    });
  } catch (error) {
    if (error instanceof ReadFailed) return errorResult(LOOKUP_FAILED_MESSAGE);
    throw error;
  }
}

// -- get_random_table ---------------------------------------------------------

async function runGetRandomTable(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  if (id && !UUID_PATTERN.test(id)) {
    return errorResult('"id" must be a table id from the list result.');
  }
  try {
    const worldId = await session.worldId();
    if (!worldId) return errorResult(NO_WORLD_MESSAGE);
    if (!id) {
      const rows = await readRows(
        session,
        `world_random_tables?world_id=eq.${encodeURIComponent(worldId)}&select=id,name,die_size&order=created_at.asc`,
      );
      return JSON.stringify({
        count: rows.length,
        tables: rows.map((row) => ({ id: row.id, name: row.name, die_size: row.die_size })),
      });
    }
    const rows = await readRows(
      session,
      `world_random_tables?id=eq.${encodeURIComponent(id)}&world_id=eq.${encodeURIComponent(worldId)}&select=id,world_id,name,die_size,rows`,
    );
    const row = rows[0];
    if (!row || row.id !== id || row.world_id !== worldId) return NOT_FOUND;
    return JSON.stringify({
      id: row.id,
      name: row.name,
      die_size: row.die_size,
      rows: Array.isArray(row.rows) ? row.rows : [],
    });
  } catch (error) {
    if (error instanceof ReadFailed) return errorResult(LOOKUP_FAILED_MESSAGE);
    throw error;
  }
}

// -- roll_random_table --------------------------------------------------------

async function runRollRandomTable(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  if (!UUID_PATTERN.test(id)) {
    return errorResult('"id" must be a table id from the list result.');
  }
  try {
    const worldId = await session.worldId();
    if (!worldId) return errorResult(NO_WORLD_MESSAGE);
    const rows = await readRows(
      session,
      `world_random_tables?id=eq.${encodeURIComponent(id)}&world_id=eq.${encodeURIComponent(worldId)}&select=id,world_id,name,die_size,rows`,
    );
    const row = rows[0];
    if (!row || row.id !== id || row.world_id !== worldId) return NOT_FOUND;
    const tableRows = readRandomTableRows(row.rows);
    if (!tableRows) {
      return errorResult("This table's rows are not shaped like random table rows.");
    }
    const dieSize = typeof row.die_size === "number" ? row.die_size : null;
    // The shared range check (#366) gates the roll: a table whose ranges
    // do not cover the die face for face is refused, naming its problem.
    const check = checkRanges({ dieSize, rows: tableRows });
    if ("problem" in check) {
      return errorResult(`This table's ranges are invalid: ${check.problem}`);
    }
    const die = dieSize ?? 100;
    const roll = Math.floor(Math.random() * die) + 1;
    const landed = tableRows.find((entry) => roll >= entry.low && roll <= entry.high);
    if (!landed) {
      return errorResult("No row of this table covers that roll.");
    }
    return JSON.stringify({
      id: row.id,
      name: row.name,
      die,
      roll,
      range: { low: landed.low, high: landed.high },
      result: landed.result,
    });
  } catch (error) {
    if (error instanceof ReadFailed) return errorResult(LOOKUP_FAILED_MESSAGE);
    throw error;
  }
}

// -- search_ruleset -----------------------------------------------------------

const RULESET_UNAVAILABLE_MESSAGE =
  "The campaign's ruleset content could not be loaded. Try again, or " +
  "answer without it.";
const RULESET_NOT_FOUND = JSON.stringify({
  found: false,
  message: "Not found in this campaign's ruleset.",
});

async function runSearchRuleset(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const query =
    typeof parsed.query === "string"
      ? parsed.query.trim().slice(0, QUERY_MAX_CHARS)
      : "";
  const rawLimit =
    typeof parsed.limit === "number" && Number.isFinite(parsed.limit)
      ? Math.trunc(parsed.limit)
      : SEARCH_DEFAULT_LIMIT;
  const limit = Math.min(SEARCH_MAX_LIMIT, Math.max(1, rawLimit));
  const content = await session.rulesetContent();
  if (!content) return errorResult(RULESET_UNAVAILABLE_MESSAGE);
  const needle = query.toLowerCase();
  const matches = (name: string): boolean =>
    !needle || name.toLowerCase().includes(needle);
  // Moves first, then oracle tables, together capped at the limit.
  const results = [
    ...content.moves
      .filter((move) => matches(move.name))
      .map((move) => ({ id: move.id, name: move.name, kind: "move" })),
    ...content.oracles
      .filter((table) => matches(table.name))
      .map((table) => ({ id: table.id, name: table.name, kind: "oracle_table" })),
  ].slice(0, limit);
  return JSON.stringify({
    count: results.length,
    results,
  });
}

// -- get_ruleset_move ---------------------------------------------------------

async function runGetRulesetMove(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  if (!id) return errorResult('"id" must be a move id from a search result.');
  const content = await session.rulesetContent();
  if (!content) return errorResult(RULESET_UNAVAILABLE_MESSAGE);
  const move = content.moves.find((entry) => entry.id === id);
  if (!move) return RULESET_NOT_FOUND;
  return JSON.stringify({
    found: true,
    id: move.id,
    name: move.name,
    text: move.text,
  });
}

// -- get_ruleset_oracle -------------------------------------------------------

async function runGetRulesetOracle(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  if (!id) return errorResult('"id" must be a table id from a search result.');
  const content = await session.rulesetContent();
  if (!content) return errorResult(RULESET_UNAVAILABLE_MESSAGE);
  const table = content.oracles.find((entry) => entry.id === id);
  if (!table) return RULESET_NOT_FOUND;
  return JSON.stringify({
    found: true,
    id: table.id,
    name: table.name,
    dice: table.dice,
    rows: table.rows.map((row) => ({
      range: { low: row.low, high: row.high },
      result: row.result,
    })),
  });
}

// -- roll_ruleset_oracle ------------------------------------------------------

async function runRollRulesetOracle(session: GmReadToolSession, args: string): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  if (!id) return errorResult('"id" must be a table id from a search result.');
  const content = await session.rulesetContent();
  if (!content) return errorResult(RULESET_UNAVAILABLE_MESSAGE);
  const table = content.oracles.find((entry) => entry.id === id);
  if (!table) return RULESET_NOT_FOUND;
  const dieSize = parseDieSize(table.dice) ?? 100;
  const roll = Math.floor(Math.random() * dieSize) + 1;
  const landed = table.rows.find(
    (row) => roll >= row.low && roll <= row.high,
  );
  if (!landed) {
    return errorResult("No row of this table covers that roll.");
  }
  return JSON.stringify({
    found: true,
    id: table.id,
    name: table.name,
    die: dieSize,
    roll,
    range: { low: landed.low, high: landed.high },
    result: landed.result,
  });
}

// -- get_recent_posts ---------------------------------------------------------

const RECENT_POSTS_DEFAULT = 20;
const RECENT_POSTS_MAX = 50;

/**
 * The speaker-naming context for this turn: the campaign's linked world id
 * is read once, on first use, and remembered, exactly as the pinned context
 * does it. Naming follows `postSpeakers.ts`, so an account's display name
 * never reaches the model.
 */
async function speakerContextOf(
  session: GmReadToolSession,
): Promise<PostSpeakerContext> {
  return {
    env: session.env,
    callerToken: session.callerToken,
    campaignId: session.campaignId,
    worldId: await session.worldId(),
    fetchImpl: session.fetchImpl,
  };
}

const NO_CHANNEL_MESSAGE =
  "No channel of this campaign has that id. Call get_recent_posts with no " +
  "channelId to list the campaign's channels.";

async function runGetRecentPosts(
  session: GmReadToolSession,
  args: string,
): Promise<string> {
  const parsed = parseArgs(args);
  if (!parsed) return errorResult("The arguments were not a JSON object.");
  const channelId =
    typeof parsed.channelId === "string" ? parsed.channelId.trim() : "";
  if (channelId && !UUID_PATTERN.test(channelId)) {
    return errorResult('"channelId" must be a channel id from the channels result.');
  }
  const rawCount =
    typeof parsed.count === "number" && Number.isFinite(parsed.count)
      ? Math.trunc(parsed.count)
      : RECENT_POSTS_DEFAULT;
  const count = Math.min(RECENT_POSTS_MAX, Math.max(1, rawCount));
  try {
    if (!channelId) {
      // This campaign's channels, through the same campaign filter the
      // app's own channel list makes (`listenToCampaignChannels`): a channel
      // of another campaign never appears, and the access rules keep a
      // direct message the GM is not in out of the result.
      const rows = await readRows(
        session,
        `chat_channels?campaign_id=eq.${encodeURIComponent(session.campaignId)}&select=id,name,kind,archived&order=created_at.asc`,
      );
      return JSON.stringify({
        count: rows.length,
        channels: rows.map((row) => ({
          id: row.id,
          name: row.name,
          kind: row.kind,
          archived: row.archived === true,
        })),
      });
    }
    // The channel is read first, with the GM's JWT, exactly as the pinned
    // context reads one: the access rules hide a direct message the GM is
    // not in, and the campaign check keeps another campaign's channel from
    // being read at all.
    const channelRows = await readRows(
      session,
      `chat_channels?id=eq.${encodeURIComponent(channelId)}&select=id,name,campaign_id`,
    );
    const channel = channelRows[0];
    if (
      !channel ||
      channel.id !== channelId ||
      channel.campaign_id !== session.campaignId
    ) {
      return JSON.stringify({ found: false, message: NO_CHANNEL_MESSAGE });
    }
    const rows = await readRows(
      session,
      `chat_posts?channel_id=eq.${encodeURIComponent(channelId)}&select=text,created_at,author_id,speaker_character_id,speaker_npc_id,gms_only&order=created_at.desc&limit=${count}`,
    );
    // A deleted post keeps its row with the text cleared (#27), and a
    // roll-only post has no words: neither carries anything to read.
    const readable = rows.filter(
      (row) => typeof row.text === "string" && (row.text as string).trim().length > 0,
    );
    const speakers = await speakerContextOf(session);
    const names = await postSpeakerNames(
      speakers,
      readable,
      await readSpeakerRoster(speakers),
    );
    return JSON.stringify({
      found: true,
      channel: { id: channel.id, name: channel.name },
      count: readable.length,
      // The newest `count` come back newest first; the model reads them
      // oldest first, as the story unfolded.
      posts: [...readable].reverse().map((row) => ({
        at: row.created_at,
        speaker: names.speakerOf(row),
        text: (row.text as string).trim(),
        ...(row.gms_only === true ? { gmOnly: true } : {}),
      })),
    });
  } catch (error) {
    if (error instanceof ReadFailed) return errorResult(LOOKUP_FAILED_MESSAGE);
    throw error;
  }
}

// -- The tool list -----------------------------------------------------------

const KIND_PARAMETER = {
  type: "string",
  enum: [...KINDS],
  description:
    "What to look at: an NPC, a location or a piece of lore from the " +
    "campaign's world, or one of the campaign's own notes.",
} as const;

/**
 * Every read tool the GM assistant offers. Later read tools add their
 * entry here; each one's guidance for the model lives in its own
 * description.
 */
export const GM_READ_TOOLS: readonly GmReadTool[] = [
  {
    definition: {
      name: SEARCH_CAMPAIGN_TOOL_NAME,
      description:
        "Look up this campaign's own material instead of guessing. Finds " +
        "NPCs, locations, lore (from the campaign's world) or notes by kind, " +
        "matching the text against each item's name or title (leave the " +
        "text out to list the first few). Returns ids and names only: call " +
        "get_campaign_item with an id to read the details. Use it whenever " +
        "the GM asks about a character, place, piece of lore or note.",
      parameters: {
        type: "object",
        properties: {
          kind: KIND_PARAMETER,
          query: {
            type: "string",
            description: "Text to look for in names or titles. Optional.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: SEARCH_MAX_LIMIT,
            description: `How many results at most (default ${SEARCH_DEFAULT_LIMIT}).`,
          },
        },
        required: ["kind"],
      },
    },
    run: runSearch,
  },
  {
    definition: {
      name: GET_CAMPAIGN_ITEM_TOOL_NAME,
      description:
        "Read one NPC, location, lore entry or note of this campaign by " +
        "kind and id (ids come from search_campaign). Returns its details " +
        "and note text, including GM-only parts, for the GM's eyes. An id " +
        "from another campaign reads as not found. When an NPC's details " +
        "include a voice, write that NPC's lines in that voice.",
      parameters: {
        type: "object",
        properties: {
          kind: KIND_PARAMETER,
          id: {
            type: "string",
            description: "The item's id, exactly as a search result gave it.",
          },
        },
        required: ["kind", "id"],
      },
    },
    run: runGet,
  },
  {
    definition: {
      name: GET_STORY_TOOL_NAME,
      description:
        "Read this campaign world's story: its chapters in order, each " +
        "with its scenes in order. Each scene carries its title, stakes, " +
        "intent, status (upcoming, in play or done), outcome and outcome " +
        "note. Use it when the GM asks about the story, what happens " +
        "next, or where the story stands.",
      parameters: { type: "object", properties: {} },
    },
    run: runGetStory,
  },
  {
    definition: {
      name: GET_RANDOM_TABLE_TOOL_NAME,
      description:
        "Read this campaign world's random tables, for encounter help " +
        "and prep. With no id, lists the world's tables (id, name and " +
        "die size; a null die size is the default d100). With an id, " +
        "returns that table's rows and their roll ranges. Use them when " +
        "the GM asks for encounter ideas, omens or something to roll " +
        "for prep.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description:
              "The table's id, exactly as the list result gave it. Leave out to list the world's tables.",
          },
        },
      },
    },
    run: runGetRandomTable,
  },
  {
    definition: {
      name: ROLL_RANDOM_TABLE_TOOL_NAME,
      description:
        "Roll the die of one of this campaign world's random tables " +
        "(id from get_random_table) and get the row the roll lands on, " +
        "for encounter help and prep. The roll is for the GM's eyes " +
        "only: it never posts to chat. Use it when the GM asks to roll " +
        "on a table.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "The table's id, exactly as the list result gave it.",
          },
        },
        required: ["id"],
      },
    },
    run: runRollRandomTable,
  },
  {
    definition: {
      name: SEARCH_RULESET_TOOL_NAME,
      description:
        "Search this campaign's ruleset for moves and oracle tables by " +
        "name (leave the text out to list the first few). Returns ids, " +
        "names and kinds: call get_ruleset_move or get_ruleset_oracle " +
        "with an id to read the details. Use it when the GM asks about " +
        "a rule, a move or an oracle table.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Text to look for in names. Optional.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: SEARCH_MAX_LIMIT,
            description: `How many results at most (default ${SEARCH_DEFAULT_LIMIT}).`,
          },
        },
      },
    },
    run: runSearchRuleset,
  },
  {
    definition: {
      name: GET_RULESET_MOVE_TOOL_NAME,
      description:
        "Read one move of this campaign's ruleset by id (ids come from " +
        "search_ruleset). Returns its name and complete rules text. Use " +
        "it when the GM asks what a move does or how it works.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "The move's id, exactly as a search result gave it.",
          },
        },
        required: ["id"],
      },
    },
    run: runGetRulesetMove,
  },
  {
    definition: {
      name: GET_RULESET_ORACLE_TOOL_NAME,
      description:
        "Read one oracle table of this campaign's ruleset by id (ids " +
        "come from search_ruleset). Returns its rows and their roll " +
        "ranges. Use it when the GM asks what an oracle table says or " +
        "what results it can give.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "The table's id, exactly as a search result gave it.",
          },
        },
        required: ["id"],
      },
    },
    run: runGetRulesetOracle,
  },
  {
    definition: {
      name: ROLL_RULESET_ORACLE_TOOL_NAME,
      description:
        "Roll the die of one oracle table of this campaign's ruleset " +
        "(id from search_ruleset) and get the row the roll lands on, " +
        "for prep. The roll is for the GM's eyes only: it never posts " +
        "to chat. Use it when the GM asks to roll on an oracle table.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "The table's id, exactly as a search result gave it.",
          },
        },
        required: ["id"],
      },
    },
    run: runRollRulesetOracle,
  },
  {
    definition: {
      name: GET_RECENT_POSTS_TOOL_NAME,
      description:
        "Read what the players have said recently in one of this " +
        "campaign's channels, so you can suggest ways to nudge them into " +
        "the story. With no channelId, lists the campaign's channels " +
        "(id, name and kind); with a channelId, returns that channel's " +
        "latest posts, oldest first, each with who spoke it and its text, " +
        "at most `count` of them (default 20, at most 50). GM-only posts " +
        "are included for the GM's eyes. Pair the players' recent posts " +
        "with the world's next scenes (get_story) and suggest " +
        "nudges the GM could use; never decide for the players, and never " +
        "write for them.",
      parameters: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description:
              "The channel's id, exactly as the channels result gave it. Leave out to list this campaign's channels.",
          },
          count: {
            type: "integer",
            minimum: 1,
            maximum: RECENT_POSTS_MAX,
            description: `How many of the latest posts at most (default ${RECENT_POSTS_DEFAULT}).`,
          },
        },
      },
    },
    run: runGetRecentPosts,
  },
];

/** The tools as the model request offers them. */
export function gmReadToolDefinitions(): UpstreamToolDefinition[] {
  return GM_READ_TOOLS.map((tool) => tool.definition);
}

/**
 * The tools for the shared tool loop, bound to one turn: the campaign's
 * world id and ruleset content are each read once, on first use, and
 * remembered for the turn. Each call to a read tool makes the loop call
 * the model again with the result.
 */
export function gmReadLoopTools(context: GmReadToolContext): ToolLoopTool[] {
  let worldRead: Promise<string | null> | undefined;
  let rulesetRead: Promise<RulesetContent | null> | undefined;
  const session: GmReadToolSession = {
    ...context,
    worldId: () => {
      worldRead ??= readRows(
        context,
        `campaigns?id=eq.${encodeURIComponent(context.campaignId)}&select=world_id`,
      ).then((rows) => {
        const worldId = rows[0]?.world_id;
        return typeof worldId === "string" && UUID_PATTERN.test(worldId) ? worldId : null;
      });
      return worldRead;
    },
    rulesetContent: () => {
      rulesetRead ??= loadCampaignRulesetContent(
        context.env,
        context.callerToken,
        context.campaignId,
        context.fetchImpl,
      ).catch((error: unknown) => {
        if (error instanceof RulesetLoadFailed) return null;
        throw error;
      });
      return rulesetRead;
    },
  };
  return GM_READ_TOOLS.map((tool) => ({
    name: tool.definition.name,
    continuesLoop: true,
    run: (args: string) => tool.run(session, args),
  }));
}
