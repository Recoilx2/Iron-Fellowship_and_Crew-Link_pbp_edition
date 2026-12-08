import type { RulesetProfile } from "config/rulesetProfile";

/** A shipped picture path under the profile's asset folder. */
export function getPublicAssetPath(
  filename: string,
  profile: RulesetProfile,
): string {
  return `/assets/${profile.assets.publicFolder}/${filename}`;
}
