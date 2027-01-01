import { Alert } from "@mui/material";
import {
  campaignsInWords,
  rulesetUsageSentence,
} from "functions/rulesetUsageWords";

/**
 * A one-line information banner telling a ruleset's creator how many
 * campaigns play by it, so they know whose games a change reaches. It
 * shows nothing when no campaign does. Given the campaigns the creator
 * belongs to by name (and how many others there are), it also says which.
 * Shared: the ruleset's page shows it, and the hand-edit forms and the
 * builder reuse it.
 */
export function RulesetUsageNotice(props: {
  campaignCount: number;
  /** The names of the campaigns the creator belongs to. */
  campaignNames?: string[];
  /** How many of the campaigns are not named. */
  otherCampaigns?: number;
}) {
  const sentence = rulesetUsageSentence(props.campaignCount);
  if (!sentence) {
    return null;
  }
  const which = campaignsInWords(
    props.campaignNames ?? [],
    props.otherCampaigns ?? 0
  );
  return (
    <Alert
      severity={"info"}
      role={"status"}
      sx={{ width: "100%", mb: 2, overflowWrap: "anywhere" }}
    >
      {which ? `${sentence} (${which})` : sentence}
    </Alert>
  );
}
