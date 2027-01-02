import { Datasworn } from "@datasworn-community/core";
import { Box, Stack } from "@mui/material";
import { getMoveOutcomes } from "functions/moveOutcomes";
import { MoveOutcomeText } from "./MoveOutcomeText";

export interface MoveOutcomesProps {
  move: Datasworn.Move;
}

/**
 * What each result of this move means (spec #1389): its strong hit, weak hit
 * and miss text, plus a match text when the ruleset writes one, under the
 * move's own rules. Datasworn keeps these apart from the move's text so a VTT
 * can show only the result it rolled; the move view shows them all, and a
 * roll's post shows the one its result matched.
 */
export function MoveOutcomes(props: MoveOutcomesProps) {
  const outcomes = getMoveOutcomes(props.move);

  if (outcomes.length === 0) {
    return null;
  }

  return (
    <Box mt={2}>
      <Stack spacing={1.5}>
        {outcomes.map((outcome) => (
          <MoveOutcomeText key={outcome.key} outcome={outcome} />
        ))}
      </Stack>
    </Box>
  );
}
