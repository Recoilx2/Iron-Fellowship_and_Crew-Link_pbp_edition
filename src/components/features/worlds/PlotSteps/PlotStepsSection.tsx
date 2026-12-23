import {
  Box,
  Checkbox,
  IconButton,
  List,
  ListItem,
  Typography,
} from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import { useStore } from "stores/store";
import { sortedPlotSteps } from "stores/world/currentWorld/plotSteps/sortedPlotSteps";

/**
 * The world's plot steps for GMs (ticket #370): the steps in story
 * order, each with a tick for done and arrows to move it. Step text
 * is written by the playset builder and the copy from a playset,
 * never by hand here (decision #483), and the whole section is
 * GM-only -- the tab that hosts it only renders for a world GM,
 * and the database returns no rows to anyone else.
 */
export function PlotStepsSection() {
  const plotStepMap = useStore(
    (store) => store.worlds.currentWorld.currentWorldPlotSteps.plotStepMap
  );
  const updatePlotStep = useStore(
    (store) => store.worlds.currentWorld.currentWorldPlotSteps.updatePlotStep
  );
  const movePlotStep = useStore(
    (store) => store.worlds.currentWorld.currentWorldPlotSteps.movePlotStep
  );
  const error = useStore(
    (store) => store.worlds.currentWorld.currentWorldPlotSteps.error
  );
  const actionError = useStore(
    (store) => store.worlds.currentWorld.currentWorldPlotSteps.actionError
  );

  const steps = sortedPlotSteps(plotStepMap);

  if (steps.length === 0 && error) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography color="error">
          Plot steps could not be loaded.
        </Typography>
      </Box>
    );
  }

  if (steps.length === 0) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography color="text.secondary">No plot steps yet.</Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }}>
      {actionError && (
        <Typography color="error" role="alert" sx={{ pb: 1 }}>
          {actionError}
        </Typography>
      )}
      <List>
        {steps.map(({ id, step }, index) => (
          <ListItem
            key={id}
            secondaryAction={
              <Box>
                <IconButton
                  aria-label={`Move ${step.title} up`}
                  disabled={index === 0}
                  onClick={() => void movePlotStep(id, "up")}
                >
                  <ArrowUpwardIcon />
                </IconButton>
                <IconButton
                  aria-label={`Move ${step.title} down`}
                  disabled={index === steps.length - 1}
                  onClick={() => void movePlotStep(id, "down")}
                >
                  <ArrowDownwardIcon />
                </IconButton>
              </Box>
            }
          >
            <Checkbox
              checked={step.done}
              inputProps={{ "aria-label": `Mark ${step.title} done` }}
              onChange={(event) =>
                void updatePlotStep(id, { done: event.target.checked })
              }
            />
            <Box>
              <Typography
                variant="subtitle1"
                sx={{
                  textDecoration: step.done ? "line-through" : undefined,
                }}
              >
                {step.title}
              </Typography>
              {step.summary && (
                <Typography variant="body2">{step.summary}</Typography>
              )}
              {step.details && (
                <Typography variant="body2" color="text.secondary">
                  {step.details}
                </Typography>
              )}
            </Box>
          </ListItem>
        ))}
      </List>
    </Box>
  );
}
