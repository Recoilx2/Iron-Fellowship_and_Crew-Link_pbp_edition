import { namesInWords } from "functions/usageInWords";

/**
 * The sentence a ruleset's creator reads while campaigns play by it
 * (#728): "1 campaign uses this ruleset; changes apply to it" or "N
 * campaigns use this ruleset; changes apply to them". Nothing for none.
 */
export function rulesetUsageSentence(campaignCount: number): string | null {
  if (!Number.isFinite(campaignCount) || campaignCount < 1) {
    return null;
  }
  return campaignCount === 1
    ? "1 campaign uses this ruleset; changes apply to it"
    : `${campaignCount} campaigns use this ruleset; changes apply to them`;
}

/**
 * The campaigns a creator belongs to by name, then the rest counted:
 * "Saltmere sessions, Lantern Hill and 2 other campaigns". Null when
 * there is nothing to say.
 */
export function campaignsInWords(
  names: string[],
  others: number
): string | null {
  return namesInWords(names, others, "campaign");
}
