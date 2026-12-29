import { Box, Typography } from "@mui/material";
import { ChangeHistory } from "components/features/rulesets/ChangeHistory";
import {
  RULESET_SETTINGS,
  settingFor,
} from "config/rulesetSettings";
import type {
  RulesetContent,
  RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import { asRecord } from "./asRecord";
import { formatValue, textOf } from "./previewText";
import type { AppliedRulesetSnapshot } from "./useProposalActions";

/**
 * The builder page's ruleset view area (#322): the ruleset as it
 * stands — its moves, oracle tables, assets, stats, condition meters
 * and settings, read from the snapshot the page holds — beside its
 * applied changes, newest first, each offering Undo. The changes are
 * the shared `ChangeHistory` (#736), the same history the ruleset's
 * page shows; it undoes through the ruleset change module (#717) and
 * hands the snapshot an undo leaves back to the page, and it re-reads
 * whenever the page's snapshot moves (`updatedAt`), so a change applied
 * or undone in the conversation lands here without a reload.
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

interface ContentSection {
  heading: string;
  items: string[];
}

/** The ruleset as it stands, by content kind, beside its settings. */
function contentSections(
  content: RulesetContent,
  settings: RulesetSettings
): ContentSection[] {
  const rules = asRecord(content.rules);
  return [
    { heading: "Moves", items: collectionNames(content.moves) },
    { heading: "Oracle tables", items: collectionNames(content.oracles) },
    { heading: "Assets", items: collectionNames(content.assets) },
    { heading: "Stats", items: rulesNames(rules?.stats) },
    { heading: "Condition meters", items: rulesNames(rules?.condition_meters) },
    {
      heading: "Settings",
      // The settings as they stand: a stored row carries only the
      // values that differ, so each registered setting reads through
      // the accessor, defaults included.
      items: RULESET_SETTINGS.map((definition) => {
        const source = {
          package: {
            _id: textOf(content._id) ?? "",
            title: textOf(content.title) ?? "",
          },
          settings,
        };
        return `${definition.name}: ${formatValue(
          settingFor(source, definition.name)
        )}`;
      }),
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
  } = props;

  return (
    <Box
      component={"section"}
      aria-label={"Ruleset view"}
      sx={{ flex: "1 1 240px", minWidth: 0 }}
    >
      <Typography variant={"h6"} component={"h2"}>
        Ruleset view
      </Typography>
      <Typography variant={"subtitle1"}>{rulesetName}</Typography>
      {contentSections(content, settings).map((section) => (
        <Box key={section.heading} sx={{ mt: 2 }}>
          <Typography variant={"subtitle2"} component={"h3"}>
            {section.heading}
          </Typography>
          {section.items.length > 0 ? (
            section.items.map((item, index) => (
              <Typography
                key={`${item}-${index}`}
                variant={"body2"}
                sx={{ overflowWrap: "anywhere" }}
              >
                {item}
              </Typography>
            ))
          ) : (
            <Typography variant={"body2"} color={"text.secondary"}>
              Nothing here yet.
            </Typography>
          )}
        </Box>
      ))}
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
