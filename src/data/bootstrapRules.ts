import { getActiveRulesetId } from "data/activeRuleset";
import { registerMountedPackages } from "./rulesets";

/**
 * The async start-up seam. Registration must finish before the ruleset id is
 * read: a mounted manifest may replace the base ruleset outright, and
 * branding is applied while it registers. main.tsx awaits this, then loads
 * that one ruleset (with its settings) into the store explicitly.
 */
export async function bootstrapRules(): Promise<string> {
  await registerMountedPackages();
  return getActiveRulesetId();
}
