import {
  Alert,
  Box,
  Button,
  Chip,
  Stack,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import {
  listRulesetChanges,
  type AppliedRulesetChange,
} from "api-calls/rulesets/listRulesetChanges";
import { undoRulesetChange } from "api-calls/rulesets/undoRulesetChange";
import { dataswornPackageProblem } from "data/mountedRulesets";
import { logError } from "functions/errorReference";
import {
  RULESET_SETTINGS,
  settingFor,
} from "config/rulesetSettings";
import type {
  RulesetContent,
  RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import { asRecord } from "./asRecord";
import { KIND_LABELS } from "./changeKindLabels";
import { formatValue, textOf } from "./previewText";
import {
  refusalText,
  type AppliedRulesetSnapshot,
} from "./useProposalActions";

/**
 * The builder page's ruleset view area (#322): the ruleset as it
 * stands — its moves, oracle tables, assets, stats, condition meters
 * and settings, read from the snapshot the page holds — beside its
 * applied changes, newest first, each offering Undo. Undo goes
 * through the undo client call, which builds the inverse change
 * with the change module and calls the creator-only apply function
 * with `undo_of`, so restoring and marking undone happen in one
 * step; a refusal (the object has changed since, say) shows on the
 * change and saves nothing. An undone change's entry stays applied
 * with an undone note (decision #330), and an undo row itself
 * offers no Undo. The history re-reads whenever the page's snapshot
 * moves (`updatedAt`), so a change applied or undone in the
 * conversation lands here without a reload.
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

/** The name a recorded change's entry leads with. */
function changeTitle(recorded: AppliedRulesetChange): string {
  const { change } = recorded;
  if (change.kind === "setting") return change.targetId;
  const object = asRecord(recorded.after) ?? asRecord(recorded.before);
  return (
    textOf(object?.name) ?? textOf(object?.label) ?? change.targetId
  );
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
    onRulesetApplied,
    refreshRulesetSnapshot,
  } = props;
  const [changes, setChanges] = useState<AppliedRulesetChange[]>([]);
  const [historyFailed, setHistoryFailed] = useState(false);
  // The latest refusal per recorded change, shown on its entry while
  // it stays undoable; cleared when its undo lands.
  const [undoProblems, setUndoProblems] = useState<Record<string, string>>(
    {}
  );
  // Changes with an undo in flight, so a second click on the same
  // entry cannot start a duplicate attempt.
  const undoBusyRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    listRulesetChanges({ rulesetId })
      .then((list) => {
        if (cancelled) return;
        setHistoryFailed(false);
        setChanges(list);
      })
      .catch((e) => {
        logError("BuilderRulesetViewArea", e);
        if (!cancelled) {
          setHistoryFailed(true);
          setChanges([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rulesetId, updatedAt]);

  const undoRecorded = async (
    recorded: AppliedRulesetChange
  ): Promise<void> => {
    if (undoBusyRef.current.has(recorded.id)) {
      return;
    }
    undoBusyRef.current.add(recorded.id);
    try {
      const result = await undoRulesetChange({
        rulesetId,
        content,
        settings,
        expectedUpdatedAt: updatedAt,
        recorded,
        validate: (changed) => dataswornPackageProblem(changed),
      });
      setUndoProblems((previous) => {
        if (!(recorded.id in previous)) {
          return previous;
        }
        const next = { ...previous };
        delete next[recorded.id];
        return next;
      });
      onRulesetApplied?.({
        content: result.content,
        settings: result.settings,
        updatedAt: result.updatedAt,
      });
    } catch (error) {
      const text = refusalText(error);
      // A refusal may mean the ruleset changed under this page (the
      // database refused this snapshot's updated_at). Refresh the
      // page-owned snapshot — as a refused proposal apply does
      // (#321) — so a retry undoes against the ruleset as it now
      // stands instead of resending the stale timestamp forever.
      // The refresh is best-effort: its result only moves the page's
      // snapshot, and this refusal still shows on the entry.
      try {
        await refreshRulesetSnapshot?.();
      } catch {
        // A failed refresh leaves this refusal showing, as above.
      }
      setUndoProblems((previous) => ({
        ...previous,
        [recorded.id]: text,
      }));
    } finally {
      undoBusyRef.current.delete(recorded.id);
    }
  };

  return (
    <Box
      component={"section"}
      aria-label={"Ruleset view"}
      sx={{ flex: "1 1 240px" }}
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
              <Typography key={`${item}-${index}`} variant={"body2"}>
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
        {historyFailed && (
          <Alert severity={"error"} sx={{ mt: 1 }}>
            Error loading applied changes.
          </Alert>
        )}
        {!historyFailed && changes.length === 0 && (
          <Typography variant={"body2"} color={"text.secondary"}>
            No changes applied yet.
          </Typography>
        )}
        <Stack spacing={1} sx={{ mt: 1 }}>
          {changes.map((recorded) => {
            const { change } = recorded;
            const title = changeTitle(recorded);
            const kindLabel =
              KIND_LABELS[change.kind as keyof typeof KIND_LABELS] ??
              "Change";
            const eyebrow = `${String(change.operation ?? "")} ${kindLabel}${
              recorded.undoOf ? " (undo)" : ""
            }`;
            const problem = undoProblems[recorded.id];
            return (
              <Box
                key={recorded.id}
                sx={{
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  p: 1,
                }}
              >
                <Stack
                  direction={"row"}
                  spacing={1}
                  alignItems={"center"}
                  sx={{ flexWrap: "wrap" }}
                >
                  <Typography
                    variant={"caption"}
                    color={"text.secondary"}
                    sx={{ textTransform: "uppercase" }}
                  >
                    {eyebrow}
                  </Typography>
                  <Chip size={"small"} label={"Applied"} />
                </Stack>
                <Typography variant={"subtitle1"} sx={{ mt: 0.5 }}>
                  {title}
                </Typography>
                {title !== change.targetId && (
                  <Typography variant={"body2"} color={"text.secondary"}>
                    {change.targetId}
                  </Typography>
                )}
                {recorded.undone && (
                  <Typography variant={"body2"} color={"text.secondary"}>
                    Undone
                  </Typography>
                )}
                {recorded.undoOf && (
                  <Typography variant={"body2"} color={"text.secondary"}>
                    Undoes an earlier change.
                  </Typography>
                )}
                <Typography
                  variant={"caption"}
                  color={"text.secondary"}
                >
                  {recorded.createdAt}
                </Typography>
                {problem && (
                  <Alert severity={"error"} sx={{ mt: 1 }}>
                    {problem}
                  </Alert>
                )}
                {!recorded.undone && !recorded.undoOf && (
                  <Stack direction={"row"} spacing={1} sx={{ mt: 1 }}>
                    <Button
                      size={"small"}
                      variant={"contained"}
                      onClick={() => void undoRecorded(recorded)}
                      aria-label={`Undo ${title}`}
                    >
                      Undo
                    </Button>
                  </Stack>
                )}
              </Box>
            );
          })}
        </Stack>
      </Box>
    </Box>
  );
}
