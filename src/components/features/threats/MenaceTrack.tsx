import { Box } from "@mui/material";
import { ProgressTrackTick } from "components/features/ProgressTrack/ProgressTrackTick";
import { getProgressTrackValueText } from "functions/trackValueText";
import {
  MENACE_BOXES,
  MENACE_TICKS_PER_BOX,
  MENACE_TRACK_TICKS,
} from "../../../../supabase/functions/shared/menaceAmounts";

/**
 * A threat's menace track as the adventure page shows it (#840): the
 * app's progress track display -- ten boxes of four ticks, drawn with
 * the same tick art and spoken with the same value text every track
 * uses -- read-only, because menace is marked during play in a
 * campaign, not here. It is not the interactive `ProgressTrack`
 * component: that one prints the track's own name above the boxes and
 * offers roll and completion controls, none of which a threat row wants
 * beside the threat's name. The box and tick counts come from the
 * shared menace amounts module (#818).
 */
export function MenaceTrack(props: { name: string; ticks: number }) {
  const ticks = Math.max(0, Math.min(props.ticks, MENACE_TRACK_TICKS));
  return (
    <Box
      role={"progressbar"}
      aria-label={`${props.name} menace`}
      aria-valuemin={0}
      aria-valuemax={MENACE_TRACK_TICKS}
      aria-valuenow={ticks}
      aria-valuetext={getProgressTrackValueText(ticks, MENACE_TRACK_TICKS)}
      sx={(theme) => ({
        display: "inline-flex",
        maxWidth: "100%",
        border: 1,
        borderColor: "divider",
        borderRadius: "4px",
        bgcolor: "background.paper",
        color:
          theme.palette.mode === "light"
            ? theme.palette.grey[600]
            : theme.palette.grey[300],
      })}
    >
      {Array.from({ length: MENACE_BOXES }, (_, box) => (
        <Box
          key={box}
          sx={{
            borderLeft: box === 0 ? 0 : 1,
            borderColor: "divider",
          }}
        >
          <ProgressTrackTick
            value={Math.max(
              0,
              Math.min(ticks - box * MENACE_TICKS_PER_BOX, MENACE_TICKS_PER_BOX)
            )}
            aria-hidden
          />
        </Box>
      ))}
    </Box>
  );
}
