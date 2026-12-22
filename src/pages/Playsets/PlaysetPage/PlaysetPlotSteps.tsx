import { Box, Button, IconButton, Stack, Typography } from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "material-ui-confirm";
import { logError } from "functions/errorReference";
import {
  deletePlaysetPlotStep,
  listPlaysetPlotSteps,
  reorderPlaysetPlotSteps,
} from "api-calls/playsets/playsetPlotSteps";
import type { PlaysetPlotStepTableRow } from "api-calls/playsets/_getRef";
import { PlaysetItemGMDetails } from "./PlaysetItemSection";

/**
 * The playset page's Plot steps section (#367): every plot step of
 * the playset in story order -- its title, its summary and its
 * GM-only details -- shown to the playset's creator only (the
 * content area only renders this for them). The creator moves a
 * step up or down and deletes a step here; reordering changes only
 * positions and keeps every step. Ticking a step done happens in
 * play, on the world the playset is copied into (#370), so a step's
 * done flag shows here but is never edited.
 */
type PlotStepsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; steps: PlaysetPlotStepTableRow[] };

export function PlaysetPlotSteps(props: { playsetId: string }) {
  const { playsetId } = props;
  const confirm = useConfirm();
  const [state, setState] = useState<PlotStepsState>({ status: "loading" });
  const [movingId, setMovingId] = useState<string | undefined>(undefined);
  const [deletingId, setDeletingId] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    listPlaysetPlotSteps({ playsetId })
      .then((steps) => {
        if (!cancelled) {
          setState({ status: "ready", steps });
        }
      })
      .catch((e) => {
        logError("PlaysetPlotSteps", e);
        if (!cancelled) {
          setState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId]);

  const handleMove = useCallback(
    (step: PlaysetPlotStepTableRow, direction: "up" | "down") => {
      if (state.status !== "ready") {
        return;
      }
      const index = state.steps.findIndex(
        (candidate) => candidate.id === step.id
      );
      const swapWith = direction === "up" ? index - 1 : index + 1;
      if (index < 0 || swapWith < 0 || swapWith >= state.steps.length) {
        return;
      }
      const reordered = [...state.steps];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(swapWith, 0, moved);
      setMovingId(step.id);
      reorderPlaysetPlotSteps({
        playsetId,
        orderedPlotStepIds: reordered.map((candidate) => candidate.id),
      })
        .then(() => {
          setState({
            status: "ready",
            steps: reordered.map((candidate, position) => ({
              ...candidate,
              sort_order: position,
            })),
          });
        })
        .catch((e) => {
          logError("PlaysetPlotSteps", e);
        })
        .finally(() => {
          setMovingId(undefined);
        });
    },
    [playsetId, state]
  );

  const handleDelete = useCallback(
    (step: PlaysetPlotStepTableRow) => {
      const name = step.title || "this plot step";
      confirm({
        title: `Delete ${name}`,
        description:
          "Are you sure you want to delete this plot step? This cannot be undone.",
        confirmationText: "Delete",
        confirmationButtonProps: {
          variant: "contained",
          color: "error",
        },
      })
        .then(async () => {
          setDeletingId(step.id);
          await deletePlaysetPlotStep({ plotStepId: step.id });
          setState((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  steps: current.steps.filter(
                    (candidate) => candidate.id !== step.id
                  ),
                }
              : current
          );
        })
        .catch(() => {
          // Cancelled, or the delete call already showed the failure.
        })
        .finally(() => {
          setDeletingId(undefined);
        });
    },
    [confirm]
  );

  return (
    <Box>
      <Typography variant={"h6"} component={"h2"}>
        Plot steps
      </Typography>
      {state.status === "loading" && (
        <Typography variant={"body2"} color={"text.secondary"}>
          Loading plot steps…
        </Typography>
      )}
      {state.status === "failed" && (
        <Typography variant={"body2"} color={"error"}>
          Plot steps could not be loaded.
        </Typography>
      )}
      {state.status === "ready" && state.steps.length === 0 && (
        <Typography variant={"body2"} color={"text.secondary"}>
          No plot steps yet.
        </Typography>
      )}
      {state.status === "ready" && (
        <Stack spacing={2} sx={{ mt: 1 }}>
          {state.steps.map((step, index) => (
            <Box key={step.id}>
              <Stack
                direction={"row"}
                spacing={1}
                alignItems={"center"}
                flexWrap={"wrap"}
              >
                <Typography variant={"subtitle1"} component={"h3"}>
                  {step.title}
                </Typography>
                {step.done && (
                  <Typography variant={"body2"} color={"text.secondary"}>
                    Done
                  </Typography>
                )}
                <IconButton
                  aria-label={`Move ${step.title} up`}
                  disabled={
                    index === 0 || movingId === step.id
                  }
                  onClick={() => handleMove(step, "up")}
                >
                  <ArrowUpwardIcon />
                </IconButton>
                <IconButton
                  aria-label={`Move ${step.title} down`}
                  disabled={
                    index === state.steps.length - 1 || movingId === step.id
                  }
                  onClick={() => handleMove(step, "down")}
                >
                  <ArrowDownwardIcon />
                </IconButton>
                <Button
                  size={"small"}
                  color={"error"}
                  aria-label={`Delete plot step ${step.title}`}
                  disabled={deletingId === step.id}
                  onClick={() => handleDelete(step)}
                >
                  Delete plot step
                </Button>
              </Stack>
              {step.summary && (
                <Typography variant={"body2"} whiteSpace={"pre-wrap"}>
                  {step.summary}
                </Typography>
              )}
              <PlaysetItemGMDetails
                lines={step.details ? [step.details] : []}
              />
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
