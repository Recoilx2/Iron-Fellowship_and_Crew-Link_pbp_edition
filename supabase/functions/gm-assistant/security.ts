/**
 * The GM assistant's own access checks (spec #10, ticket #151): GM
 * membership of a campaign, checked before anything else on every route,
 * and the campaign's ruleset catalogue name for the prompt. The sign-in
 * check itself (verifying the caller's token) is shared by every AI
 * function and lives in `../_shared/ai/caller.ts` (ticket #312); what a
 * verified caller may do stays here.
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";

/**
 * The server-side gate beside the access rules (spec #10, story 4): only
 * GMs of the campaign pass, and every assistant route checks this before
 * reading or writing anything.
 */
export async function isCampaignGm(
  env: GmAssistantEnv,
  callerToken: string,
  userId: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<boolean> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `campaign_members?campaign_id=eq.${encodeURIComponent(campaignId)}&user_id=eq.${encodeURIComponent(userId)}&select=role`,
    fetchImpl,
  );
  if (status !== 200) return false;
  return rows.some((row) => row.role === "gm");
}

/**
 * The catalogue name of a campaign's ruleset (ticket #292): the campaign
 * row names its ruleset id, and the rulesets catalogue names it. Both
 * reads carry the caller's JWT, so row-level security stays the only
 * gate. Any missing row or failed read names nothing (blank), and the
 * caller falls back to a prompt that names no ruleset rather than
 * failing the request over a label.
 */
export async function campaignRulesetName(
  env: GmAssistantEnv,
  callerToken: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<string> {
  try {
    const campaign = await postgrest(
      env,
      callerToken,
      `campaigns?id=eq.${encodeURIComponent(campaignId)}&select=ruleset_id`,
      fetchImpl,
    );
    if (campaign.status !== 200 || campaign.rows.length === 0) return "";
    const rulesetId = (campaign.rows[0] as { ruleset_id?: unknown }).ruleset_id;
    if (typeof rulesetId !== "string" || !rulesetId.trim()) return "";
    const ruleset = await postgrest(
      env,
      callerToken,
      `rulesets?id=eq.${encodeURIComponent(rulesetId)}&select=name`,
      fetchImpl,
    );
    if (ruleset.status !== 200 || ruleset.rows.length === 0) return "";
    const name = (ruleset.rows[0] as { name?: unknown }).name;
    return typeof name === "string" ? name.trim() : "";
  } catch {
    return "";
  }
}
