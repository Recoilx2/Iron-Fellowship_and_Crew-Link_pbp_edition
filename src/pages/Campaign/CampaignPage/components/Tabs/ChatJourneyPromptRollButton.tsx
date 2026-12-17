import { Button } from "@mui/material";
import DiceIcon from "@mui/icons-material/Casino";
import { useStore } from "stores/store";

/**
 * The roll button on a journey prompt post (#342): rendered from the
 * post's structured move id (#346), never parsed from its text, and only
 * when the campaign's ruleset has that move — an unknown move id leaves
 * the post naming it with no button. Clicking opens the move through
 * the same dialog the moves list opens (`openDialog`), for the clicker
 * in their own session — their active character when they have one, no
 * character otherwise, the GM's view for a GM — and posts no roll: the
 * player still decides and rolls in the dialog.
 */
export function ChatJourneyPromptRollButton(props: { moveId: string }) {
  const { moveId } = props;
  const move = useStore((store) => store.rules.moveMaps.moveMap[moveId]);
  const openDialog = useStore((store) => store.appState.openDialog);

  if (!move) {
    return null;
  }

  return (
    <Button
      size={"small"}
      variant={"contained"}
      startIcon={<DiceIcon fontSize={"small"} />}
      aria-label={`Roll ${move.name}`}
      aria-haspopup={"dialog"}
      onClick={() => openDialog(move._id)}
      sx={{ mt: 0.5 }}
    >
      Roll {move.name}
    </Button>
  );
}
