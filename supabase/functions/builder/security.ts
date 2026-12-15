/**
 * The builder's own access check (spec #248, ticket #316): only the
 * creator of a user ruleset may use its builder, checked server-side
 * on every route before anything is read beyond the ruleset row
 * itself. The sign-in check (verifying the caller's token) is shared
 * by every AI function and lives in `../_shared/ai/caller.ts`
 * (ticket #312); what a verified caller may do stays here.
 *
 * The rulesets catalogue is readable by every signed-in user, so this
 * in-code creator check is the gate for the builder routes; the
 * conversation and message tables' row-level security (ticket #315)
 * is the second gate on the data itself. Both reads carry the
 * caller's JWT, so row-level security stays the only other gate and
 * the service role is never used.
 */
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import type { BuilderRulesetForSummary } from "./summary.ts";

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
