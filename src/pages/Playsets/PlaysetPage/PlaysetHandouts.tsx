import { Box, Typography } from "@mui/material";
import { PlaysetSectionTitleRow } from "./PlaysetItemSection";

/**
 * The adventure page's Handouts section (#802), empty for now: its
 * own ticket fills it with the adventure's handouts. Until then it
 * reports no count (its entry in the section list and the phone hub
 * shows none); `onCountChange` is the callback that ticket will
 * report the loaded handout count through, as the other item
 * sections do.
 */
export function PlaysetHandouts(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  // The props are the interface the filling ticket will use; until
  // then the section deliberately reads none of them.
  void props;
  return (
    <Box>
      <PlaysetSectionTitleRow title={"Handouts"} />
      <Box sx={{ px: 2, py: 2 }}>
        <Typography variant={"body2"} color={"text.secondary"}>
          No handouts yet.
        </Typography>
      </Box>
    </Box>
  );
}
