import { Box, Button, Collapse, Typography } from "@mui/material";
import { useId, useState } from "react";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import type { MoveOutcome } from "functions/moveOutcomes";
import { useIsMobile } from "hooks/useIsMobile";

export interface MoveOutcomeTextProps {
  outcome: MoveOutcome;
  /**
   * Starts folded on a phone, behind its name: a roll post's outcome text is
   * long, and the post is one of many in the feed. A tap unfolds it.
   */
  foldOnPhone?: boolean;
}

/**
 * One of a move's outcomes, named and then written out (spec #1389): the move
 * view shows all of them, and a roll post shows the one the roll matched. The
 * text goes through MarkdownRenderer, so a ruleset's own formatting and its
 * Datasworn references read the same here as in the rest of a move.
 */
export function MoveOutcomeText(props: MoveOutcomeTextProps) {
  const { outcome, foldOnPhone } = props;
  const isPhone = useIsMobile();
  const [unfolded, setUnfolded] = useState(false);
  const contentId = useId();

  const foldable = !!foldOnPhone && isPhone;
  const folded = foldable && !unfolded;

  const text = <MarkdownRenderer markdown={outcome.markdown} />;

  return (
    <Box>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1,
        }}
      >
        <Typography variant={"overline"} component={"h3"} sx={{ py: 0 }}>
          {outcome.label}
        </Typography>
        {foldable && (
          <Button
            size={"small"}
            color={"inherit"}
            aria-expanded={!folded}
            aria-controls={contentId}
            onClick={() => setUnfolded((value) => !value)}
            // A phone's smallest touch target, as the shared layout check
            // measures it.
            sx={{ minWidth: 44, minHeight: 44, flexShrink: 0 }}
          >
            {`${folded ? "Show" : "Hide"} ${outcome.label.toLowerCase()} text`}
          </Button>
        )}
      </Box>
      {foldable ? (
        <Collapse in={!folded} id={contentId}>
          {text}
        </Collapse>
      ) : (
        text
      )}
    </Box>
  );
}
