import { Alert, Box, Button, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import {
  listRulesetChanges,
  type AppliedRulesetChange,
} from "api-calls/rulesets/listRulesetChanges";
import {
  undo as undoThroughModule,
  type RulesetSnapshot,
} from "api-calls/rulesets/rulesetChangeModule";
import { logError } from "functions/errorReference";
import { asRecord } from "pages/Rulesets/RulesetBuilderPage/asRecord";
import { KIND_LABELS } from "pages/Rulesets/RulesetBuilderPage/changeKindLabels";
import { textOf } from "pages/Rulesets/RulesetBuilderPage/previewText";

/** The name a recorded change is about: the object's, else its target id. */
function changeSubject(recorded: AppliedRulesetChange): string {
  const { change } = recorded;
  if (change.kind === "setting") return change.targetId;
  const object = asRecord(recorded.after) ?? asRecord(recorded.before);
  return textOf(object?.name) ?? textOf(object?.label) ?? change.targetId;
}

/**
 * A recorded change in words, as "Added the move Read the Tides" or
 * "Edited the oracle table Harbour Rumours". A setting reads "Changed
 * the setting ..." (or "Reset" when the change removed its stored value).
 */
export function changeInWords(recorded: AppliedRulesetChange): string {
  const { change } = recorded;
  const noun = (
    KIND_LABELS[change.kind as keyof typeof KIND_LABELS] ?? "change"
  ).toLowerCase();
  const subject = changeSubject(recorded);
  let verb: string;
  if (change.kind === "setting") {
    verb = change.operation === "remove" ? "Reset" : "Changed";
  } else if (change.operation === "add") {
    verb = "Added";
  } else if (change.operation === "remove") {
    verb = "Removed";
  } else {
    verb = "Edited";
  }
  return `${verb} the ${noun} ${subject}`;
}

function whoInWords(
  appliedBy: string | null | undefined,
  currentUserId: string | null | undefined
): string {
  if (appliedBy && appliedBy === currentUserId) return "You";
  return appliedBy ? "Someone else" : "Someone";
}

function whenInWords(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return createdAt;
  return date.toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * One ruleset's recorded changes (#736), shared by the builder's ruleset
 * view and the ruleset's page: newest first, each in words with who made
 * it and when, and Undo on each change that can still be undone. An
 * undone change keeps its "Undone" note and offers no Undo, and an undo
 * row offers none either (decision #330). Undo goes through the ruleset
 * change module (#717); this piece keeps only its own screen state: the
 * list it read, a refusal per change and which undos are in flight. A
 * refusal shows on the change and saves nothing; a success hands the
 * snapshot it leaves to `onApplied`.
 *
 * The history reads again whenever the caller's snapshot moves
 * (`updatedAt`), so a change applied elsewhere on the screen lands here
 * without a reload. With no snapshot there is nothing to undo against,
 * so no Undo is offered.
 */
export function ChangeHistory(props: {
  rulesetId: string;
  /** The ruleset as the caller last read it; null offers no Undo. */
  snapshot: RulesetSnapshot | null;
  /** The signed-in person, so their own changes read as "You". */
  currentUserId?: string | null;
  /** Called after an undo lands, with the snapshot it leaves. */
  onApplied?: (snapshot: RulesetSnapshot) => void;
  /**
   * Re-reads the ruleset after a refused undo, so a retry runs against
   * the ruleset as it now stands instead of resending a stale timestamp.
   */
  refreshSnapshot?: () => Promise<unknown>;
}) {
  const { rulesetId, snapshot, currentUserId, onApplied, refreshSnapshot } =
    props;
  const [changes, setChanges] = useState<AppliedRulesetChange[]>([]);
  const [historyFailed, setHistoryFailed] = useState(false);
  // The latest refusal per recorded change, shown on its entry while it
  // stays undoable; cleared when its undo lands.
  const [undoProblems, setUndoProblems] = useState<Record<string, string>>(
    {}
  );
  // Changes with an undo in flight, so a second click on the same entry
  // cannot start a duplicate attempt.
  const undoBusyRef = useRef<Set<string>>(new Set());
  const updatedAt = snapshot?.updatedAt;

  useEffect(() => {
    let cancelled = false;
    listRulesetChanges({ rulesetId })
      .then((list) => {
        if (cancelled) return;
        setHistoryFailed(false);
        setChanges(list);
      })
      .catch((e) => {
        logError("ChangeHistory", e);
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
    if (!snapshot || undoBusyRef.current.has(recorded.id)) {
      return;
    }
    undoBusyRef.current.add(recorded.id);
    try {
      // A refusal may mean the ruleset changed under this screen (the
      // database refused the snapshot's updated_at). The module
      // refreshes the caller's snapshot through this callback, so a
      // retry undoes against the ruleset as it now stands. The refresh
      // is best-effort: the refusal still shows on the entry.
      const outcome = await undoThroughModule(snapshot, recorded, {
        rulesetId,
        refresh: async () => {
          await refreshSnapshot?.();
        },
      });
      if ("refused" in outcome) {
        setUndoProblems((previous) => ({
          ...previous,
          [recorded.id]: outcome.refused,
        }));
        return;
      }
      setUndoProblems((previous) => {
        if (!(recorded.id in previous)) {
          return previous;
        }
        const next = { ...previous };
        delete next[recorded.id];
        return next;
      });
      onApplied?.(outcome.snapshot);
    } finally {
      undoBusyRef.current.delete(recorded.id);
    }
  };

  return (
    <Box>
      {historyFailed && (
        <Alert severity={"error"} sx={{ m: 2 }}>
          Error loading applied changes.
        </Alert>
      )}
      {!historyFailed && changes.length === 0 && (
        <Typography
          variant={"body2"}
          color={"text.secondary"}
          sx={{ px: 2, py: 1.5 }}
        >
          No changes applied yet.
        </Typography>
      )}
      <Box component={"ul"} sx={{ listStyle: "none", m: 0, p: 0 }}>
        {changes.map((recorded) => {
          const subject = changeSubject(recorded);
          const problem = undoProblems[recorded.id];
          const canUndo = !recorded.undone && !recorded.undoOf && snapshot;
          return (
            <Box
              component={"li"}
              key={recorded.id}
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 1,
                px: 2,
                py: 1,
                minWidth: 0,
                borderBottom: 1,
                borderColor: "divider",
                "&:last-of-type": { borderBottom: 0 },
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography
                  variant={"body1"}
                  sx={{ overflowWrap: "anywhere" }}
                >
                  {changeInWords(recorded)}
                  {recorded.undoOf ? " (undo of an earlier change)" : ""}
                </Typography>
                <Typography variant={"caption"} color={"text.secondary"}>
                  {`${whoInWords(recorded.appliedBy, currentUserId)}, ${whenInWords(
                    recorded.createdAt
                  )}`}
                </Typography>
                {recorded.undone && (
                  <Typography
                    variant={"body2"}
                    color={"text.secondary"}
                    component={"p"}
                  >
                    Undone
                  </Typography>
                )}
                {problem && (
                  <Alert severity={"error"} sx={{ mt: 1 }}>
                    {problem}
                  </Alert>
                )}
              </Box>
              {canUndo && (
                <Button
                  variant={"text"}
                  onClick={() => void undoRecorded(recorded)}
                  aria-label={`Undo ${subject}`}
                  sx={{ flexShrink: 0, minHeight: { xs: 44 }, minWidth: 44 }}
                >
                  Undo
                </Button>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
