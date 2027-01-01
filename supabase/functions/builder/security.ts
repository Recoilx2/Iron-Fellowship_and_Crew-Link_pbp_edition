/**
 * The builder's own access check (spec #248, ticket #316; playset
 * target #487): only the creator of the conversation's target may use
 * its builder -- the creator of a user ruleset, or the creator of a
 * playset -- checked server-side on every route before anything is
 * read beyond the target row itself. The sign-in check (verifying the
 * caller's token) is shared by every AI function and lives in
 * `../_shared/ai/caller.ts` (ticket #312); what a verified caller may
 * do stays here.
 *
 * The rulesets catalogue and the playsets list are readable by every
 * signed-in user, so this in-code creator check is the gate for the
 * builder routes; the conversation and message tables' row-level
 * security (ticket #315) is the second gate on the data itself. Both
 * reads carry the caller's JWT, so row-level security stays the only
 * other gate and the service role is never used.
 */
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import type {
  BuilderPlaysetChapter,
  BuilderPlaysetItemNames,
  BuilderRulesetForSummary,
} from "./summary.ts";
import { listUploadedPlaysetImageNames } from "./documents.ts";

/** One rulesets catalogue row, as the builder reads it. */
export interface BuilderRulesetRow extends BuilderRulesetForSummary {
  creator: string | null;
  source: string;
  copiedFrom: unknown;
}

function rowFrom(
  raw: Record<string, unknown>,
): BuilderRulesetRow | null {
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.source !== "string" || !raw.source) return null;
  return {
    id: raw.id,
    name:
      typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : raw.id,
    creator: typeof raw.creator === "string" ? raw.creator : null,
    source: raw.source,
    content: raw.content ?? null,
    settings: raw.settings ?? {},
    copiedFrom: raw.copied_from ?? null,
  };
}

/**
 * The ruleset row named by `rulesetId`, whoever the caller is, or null
 * when there is no such readable row (or the read failed). Callers
 * decide what a missing row means; this only shapes the row.
 */
export async function readRuleset(
  env: BuilderEnv,
  callerToken: string,
  rulesetId: string,
  fetchImpl: UpstreamFetch,
): Promise<BuilderRulesetRow | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `rulesets?id=eq.${encodeURIComponent(rulesetId)}&select=id,name,creator,source,content,settings,copied_from`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  return rowFrom(rows[0]);
}

/**
 * The ruleset row only when the caller created this user ruleset:
 * a built-in or mounted row has no creator, and another user's row
 * names someone else, so both read as null and are refused by the
 * caller. Failing closed on a failed read is deliberate: a creator
 * check that errored open would hand the builder to anyone.
 */
export async function readCreatorRuleset(
  env: BuilderEnv,
  callerToken: string,
  userId: string,
  rulesetId: string,
  fetchImpl: UpstreamFetch,
): Promise<BuilderRulesetRow | null> {
  const row = await readRuleset(env, callerToken, rulesetId, fetchImpl);
  if (!row || row.source !== "user" || row.creator !== userId) return null;
  return row;
}

/** One playsets row, as the builder reads it. */
export interface BuilderPlaysetRow {
  id: string;
  name: string;
  creator: string | null;
}

function playsetRowFrom(
  raw: Record<string, unknown>,
): BuilderPlaysetRow | null {
  if (typeof raw.id !== "string" || !raw.id) return null;
  return {
    id: raw.id,
    name:
      typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : raw.id,
    creator: typeof raw.creator === "string" ? raw.creator : null,
  };
}

/**
 * The playset row named by `playsetId`, whoever the caller is, or null
 * when there is no such readable row (or the read failed).
 */
export async function readPlayset(
  env: BuilderEnv,
  callerToken: string,
  playsetId: string,
  fetchImpl: UpstreamFetch,
): Promise<BuilderPlaysetRow | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `playsets?id=eq.${encodeURIComponent(playsetId)}&select=id,name,creator`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return null;
  return playsetRowFrom(rows[0]);
}

/**
 * The playset row only when the caller created this playset: another
 * user's row names someone else, so it reads as null and is refused
 * by the caller. Failing closed on a failed read, as the ruleset
 * check does.
 */
export async function readCreatorPlayset(
  env: BuilderEnv,
  callerToken: string,
  userId: string,
  playsetId: string,
  fetchImpl: UpstreamFetch,
): Promise<BuilderPlaysetRow | null> {
  const row = await readPlayset(env, callerToken, playsetId, fetchImpl);
  if (!row || row.creator !== userId) return null;
  return row;
}

/**
 * The names in one playset items table, in the order rows come back:
 * the `name` column for locations, NPCs, lore and random tables.
 */
async function readPlaysetItemNamesFrom(
  env: BuilderEnv,
  callerToken: string,
  table: string,
  column: string,
  playsetId: string,
  fetchImpl: UpstreamFetch,
): Promise<string[] | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `${table}?playset_id=eq.${encodeURIComponent(playsetId)}&select=${column}`,
    fetchImpl,
  );
  if (status !== 200) return null;
  return rows.flatMap((row) =>
    typeof row[column] === "string" ? [row[column] as string] : [],
  );
}

/**
 * The rows of one ordered playset table (chapters, scenes) in story
 * order (`sort_order` ascending), or null when the read fails.
 */
async function readOrderedPlaysetRows(
  env: BuilderEnv,
  callerToken: string,
  table: string,
  select: string,
  playsetId: string,
  fetchImpl: UpstreamFetch,
): Promise<Record<string, unknown>[] | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `${table}?playset_id=eq.${encodeURIComponent(playsetId)}&select=${select}&order=sort_order.asc`,
    fetchImpl,
  );
  if (status !== 200) return null;
  return rows;
}

/**
 * Chapters in story order, each with its scenes' titles in story
 * order: the scene rows come back ordered, so grouping them by
 * chapter keeps each chapter's scenes ordered. A scene naming no
 * chapter read here adds no line (the foreign key forbids it).
 */
function chaptersWithScenes(
  chapterRows: readonly Record<string, unknown>[],
  sceneRows: readonly Record<string, unknown>[],
): BuilderPlaysetChapter[] {
  const scenesByChapter = new Map<string, string[]>();
  for (const row of sceneRows) {
    if (typeof row.chapter_id !== "string") continue;
    if (typeof row.title !== "string") continue;
    const scenes = scenesByChapter.get(row.chapter_id) ?? [];
    scenes.push(row.title);
    scenesByChapter.set(row.chapter_id, scenes);
  }
  return chapterRows.map((row) => ({
    title: typeof row.title === "string" ? row.title : "",
    scenes:
      typeof row.id === "string" ? (scenesByChapter.get(row.id) ?? []) : [],
  }));
}

/**
 * The playset's location, NPC and lore names, random table names
 * and chapters with their scenes' titles in story order (#378, #393),
 * read with the caller's JWT so
 * the items' creator-only rules stay the gate; null when any read
 * fails, for the caller to refuse as a failed read — never a
 * partial summary passed off as the playset's.
 */
export async function readPlaysetItemNames(
  env: BuilderEnv,
  callerToken: string,
  playsetId: string,
  fetchImpl: UpstreamFetch,
  userId: string,
): Promise<BuilderPlaysetItemNames | null> {
  const [
    locations,
    npcs,
    lore,
    randomTables,
    chapterRows,
    sceneRows,
    uploadedImages,
  ] = await Promise.all([
    readPlaysetItemNamesFrom(
      env,
      callerToken,
      "playset_locations",
      "name",
      playsetId,
      fetchImpl,
    ),
    readPlaysetItemNamesFrom(
      env,
      callerToken,
      "playset_npcs",
      "name",
      playsetId,
      fetchImpl,
    ),
    readPlaysetItemNamesFrom(
      env,
      callerToken,
      "playset_lore",
      "name",
      playsetId,
      fetchImpl,
    ),
    readPlaysetItemNamesFrom(
      env,
      callerToken,
      "playset_random_tables",
      "name",
      playsetId,
      fetchImpl,
    ),
    readOrderedPlaysetRows(
      env,
      callerToken,
      "playset_chapters",
      "id,title",
      playsetId,
      fetchImpl,
    ),
    readOrderedPlaysetRows(
      env,
      callerToken,
      "playset_scenes",
      "chapter_id,title",
      playsetId,
      fetchImpl,
    ),
    listUploadedPlaysetImageNames(
      env,
      callerToken,
      fetchImpl,
      userId,
      playsetId,
    ),
  ]);
  if (
    locations === null ||
    npcs === null ||
    lore === null ||
    randomTables === null ||
    chapterRows === null ||
    sceneRows === null ||
    uploadedImages === null
  ) {
    return null;
  }
  return {
    locations,
    npcs,
    lore,
    randomTables,
    chapters: chaptersWithScenes(chapterRows, sceneRows),
    uploadedImages,
  };
}
