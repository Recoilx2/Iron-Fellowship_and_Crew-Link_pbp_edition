import { Box, Typography } from "@mui/material";
import { PlaysetSectionTitleRow } from "./PlaysetItemSection";

/**
 * The adventure page's Source books section (#802), empty for now:
 * its own tickets fill it with the adventure's source books and
 * their reader. Until then it reports no count (its entry in the
 * section list and the phone hub shows none); `onCountChange` is
 * the callback those tickets will report the loaded book count
 * through, as the other item sections do.
 */
export function PlaysetSourceBooks(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  // The props are the interface the filling ticket will use; until
  // then the section deliberately reads none of them.
  void props;
  return (
    <Box>
      <PlaysetSectionTitleRow title={"Source books"} />
      <Box sx={{ px: 2, py: 2 }}>
        <Typography variant={"body2"} color={"text.secondary"}>
          No source books yet.
        </Typography>
      </Box>
    </Box>
  );
}
