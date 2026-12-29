import { Box, Button, Typography } from "@mui/material";
import { Link } from "react-router-dom";
import { ChangeHistory } from "components/features/rulesets/ChangeHistory";
import { RulesetUsageNotice } from "components/features/rulesets/RulesetUsageNotice";
import { describeRulesetSettings } from "functions/rulesetSettingsInWords";
import { constructRulesetPath } from "../routes";
import type {
  RulesetContent,
  RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import { asRecord } from "./asRecord";
import { BuilderContentsRows } from "./BuilderContentsRows";
import { textOf } from "./previewText";
import type { AppliedRulesetSnapshot } from "./useProposalActions";

/**
 * The builder page's ruleset summary (#752, replacing the #322 view):
 * a compact, readable account of what the ruleset already holds --
 * each kind (moves, oracle tables, assets, stats, condition meters)
 * with its count and its names to expand, and its settings in words
 * through the settings-in-words helper (#726) -- beside the shared
 * usage notice (#728, shown when campaigns play by it) and the
 * shared change history with Undo (#736). Everything reads from the
 * snapshot the page holds, so a change applied or undone in the
 * conversation lands here without a reload. Read-only: the only
 * action here is Undo, through the ruleset change module (#717).
 */

/** The names in a collection section, nested collections included. */
function collectionNames(section: unknown): string[] {
  const names: string[] = [];
  const walk = (value: unknown): void => {
    const record = asRecord(value);
    if (!record) return;
    for (const nodeValue of Object.values(record)) {
      const node = asRecord(nodeValue);
      if (!node) continue;
      const contents = asRecord(node.contents);
      if (contents) {
        for (const entryValue of Object.values(contents)) {
          const entry = asRecord(entryValue);
          names.push(
            textOf(entry?.name) ??
              textOf(entry?.label) ??
              textOf(entry?._id) ??
              "Unnamed"
          );
        }
      }
      walk(node.collections);
    }
  };
  walk(section);
  return names;
}

/** The labels in a rules-section dictionary (stats, condition meters). */
function rulesNames(entries: unknown): string[] {
  const record = asRecord(entries);
  if (!record) return [];
  return Object.entries(record).map(
    ([key, value]) => textOf(asRecord(value)?.label) ?? key
  );
}

/** The ruleset as it stands, by content kind, beside its settings in words. */
function summarySections(
  content: RulesetContent,
  settings: RulesetSettings
): { heading: string; items: string[] }[] {
  const rules = asRecord(content.rules);
  return [
    { heading: "Moves", items: collectionNames(content.moves) },
    { heading: "Oracle tables", items: collectionNames(content.oracles) },
    { heading: "Assets", items: collectionNames(content.assets) },
    { heading: "Stats", items: rulesNames(rules?.stats) },
    { heading: "Condition meters", items: rulesNames(rules?.condition_meters) },
    {
      heading: "Settings",
      // The settings in words (#726): a stored row carries only the
      // values that differ, so each registered setting reads through
      // the helper over its default; never raw JSON.
      items: describeRulesetSettings({
        package: {
          _id: textOf(content._id) ?? "",
          title: textOf(content.title) ?? "",
        },
        settings,
      }).map((sentence) => `${sentence.label}: ${sentence.text}`),
    },
  ];
}

export function BuilderRulesetViewArea(props: {
  rulesetName: string;
  rulesetId: string;
  /** The ruleset's current content, as the page holds it. */
  content: RulesetContent;
  /** The ruleset's current settings, beside the content. */
  settings: RulesetSettings;
  /** The `updated_at` the content and settings were read at. */
  updatedAt: string;
  /** The signed-in person, so their own changes read as "You". */
  currentUserId?: string | null;
  /** Called after an undo lands, with the snapshot it leaves. */
  onRulesetApplied?: (applied: AppliedRulesetSnapshot) => void;
  /**
   * Re-reads the ruleset row and hands the page's refreshed snapshot
   * back, or null when the refresh fails or cannot be trusted. Called
   * after a refused undo so a retry runs against the ruleset as it
   * now stands instead of resending the stale timestamp (#322 review).
   */
  refreshRulesetSnapshot?: () => Promise<AppliedRulesetSnapshot | null>;
  /** How many campaigns play by this ruleset, for the usage notice. */
  campaignCount?: number;
  /** The campaigns the creator belongs to, named in the usage notice. */
  campaignNames?: string[];
  /** How many of those campaigns the notice does not name. */
  otherCampaigns?: number;
}) {
  const {
    rulesetName,
    rulesetId,
    content,
    settings,
    updatedAt,
    currentUserId,
    onRulesetApplied,
    refreshRulesetSnapshot,
    campaignCount,
    campaignNames,
    otherCampaigns,
  } = props;

  return (
    <Box
      component={"section"}
      aria-label={"Ruleset view"}
      sx={{
        flex: "1 1 360px",
        maxWidth: 360,
        width: "100%",
        minWidth: 0,
      }}
    >
      <Typography variant={"h6"} component={"h2"}>
        Ruleset view
      </Typography>
      <Typography variant={"subtitle1"} sx={{ overflowWrap: "anywhere" }}>
        {rulesetName}
      </Typography>
      <Box sx={{ mt: 1 }}>
        <Button
          component={Link}
          to={constructRulesetPath(rulesetId)}
          variant={"outlined"}
          sx={{ minHeight: 44 }}
        >
          {`Open ${rulesetName}`}

        </Button>
      </Box>
      {campaignCount !== undefined && (
        <Box sx={{ mt: 2 }}>
          <RulesetUsageNotice
            campaignCount={campaignCount}
            campaignNames={campaignNames}
            otherCampaigns={otherCampaigns}
          />
        </Box>
      )}
      <Box sx={{ mt: 1 }}>
        <BuilderContentsRows sections={summarySections(content, settings)} />
      </Box>
      <Box
        component={"section"}
        aria-label={"Applied changes"}
        sx={{ mt: 3 }}
      >
        <Typography variant={"subtitle2"} component={"h3"}>
          Applied changes
        </Typography>
        <ChangeHistory
          rulesetId={rulesetId}
          snapshot={{ content, settings, updatedAt }}
          currentUserId={currentUserId}
          onApplied={onRulesetApplied}
          refreshSnapshot={refreshRulesetSnapshot}
        />
      </Box>
    </Box>
  );
}
