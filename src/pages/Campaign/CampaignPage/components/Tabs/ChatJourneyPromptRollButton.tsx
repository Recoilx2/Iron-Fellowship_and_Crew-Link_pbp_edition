import { Button } from "@mui/material";
import DiceIcon from "@mui/icons-material/Casino";
import { findActiveCampaignCharacter } from "functions/isActiveCampaignCharacter";
import { useStore } from "stores/store";

/**
 * The roll button on a journey prompt post (#342): rendered from the
 * post's structured move id (#346), never parsed from its text, and only
 * when the campaign's ruleset has that move — an unknown move id leaves
 * the post naming it with no button. Clicking opens the move through
 * the same dialog the moves list opens (`openDialog`), for the clicker
 * in their own session, and posts no roll: the player still decides and
 * rolls in the dialog.
 *
 * The move dialog reads the character it rolls for from the sheet's
 * current character, which only the character-sheet route sets — on
 * this campaign page it is never set, so a click here would open the
 * move with no character even for a player who has one in the campaign
 * (#342 round 3). The click therefore binds the clicker's active
 * character in this campaign as the current character first (clearing
 * it when they have none, as a GM with no character there); the dialog,
 * its rollers and the roll itself then behave exactly as they do from
 * the character sheet. The bind is not restored on dialog close: it
 * stands until the next journey click, a character-sheet visit, or
 * sign-out rebinds it, so campaign-page listeners keyed on the current
 * character (settings, notes) act for the bound character meanwhile —
 * the same state the character sheet leaves while it is open.
 */
export function ChatJourneyPromptRollButton(props: { moveId: string }) {
  const { moveId } = props;
  const move = useStore((store) => store.rules.moveMaps.moveMap[moveId]);
  const openDialog = useStore((store) => store.appState.openDialog);
  const uid = useStore((store) => store.auth.uid);
  const campaignId = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaignId
  );
  const characterMap = useStore(
    (store) => store.campaigns.currentCampaign.characters.characterMap
  );
  const setCurrentCharacterId = useStore(
    (store) => store.characters.currentCharacter.setCurrentCharacterId
  );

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
      onClick={() => {
        const activeCharacterId = uid
          ? findActiveCampaignCharacter(characterMap ?? {}, uid, campaignId)?.[0]
          : undefined;
        setCurrentCharacterId(activeCharacterId);
        openDialog(move._id);
      }}
      sx={{ mt: 0.5 }}
    >
      Roll {move.name}
    </Button>
  );
}
