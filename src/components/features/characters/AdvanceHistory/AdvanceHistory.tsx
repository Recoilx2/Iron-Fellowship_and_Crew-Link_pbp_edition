import { Box, Button, Stack, Typography } from "@mui/material";
import { useConfirm } from "material-ui-confirm";
import { useEffect, useState } from "react";
import type { CharacterAdvance } from "api-calls/advancement/_advance.type";
import { fetchCharacterAdvances } from "api-calls/advancement/fetchCharacterAdvances";
import { undoCharacterAdvance } from "api-calls/advancement/undoCharacterAdvance";
import { useCurrentUserIsGm } from "hooks/useCurrentUserIsGm";
import { ADVANCE_TOUCH_SX } from "./advanceTouchSx";

export interface AdvanceHistoryProps {
  characterId: string;
  /** The character's campaign, when it plays in one. */
  campaignId?: string | null;
  /** The signed-in person owns the character. */
  isOwner: boolean;
  /**
   * Changes whenever the character's assets or experience do, so the list
   * follows an advance or an undo made by someone else.
   */
  refreshKey: string;
}

/**
 * The advances a character has made (#1389), each with Undo for whoever
 * may undo it: a GM of the character's campaign (the screens here do not
 * decide that, the database does); on a character outside any campaign,
 * its owner, for the latest advance only. Shows nothing when there are
 * none.
 */
export function AdvanceHistory(props: AdvanceHistoryProps) {
  const { characterId, campaignId, isOwner, refreshKey } = props;
  const isGm = useCurrentUserIsGm();
  const confirm = useConfirm();
  const [advances, setAdvances] = useState<CharacterAdvance[]>([]);
  const [busy, setBusy] = useState(false);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let current = true;
    fetchCharacterAdvances({ characterId })
      .then((found) => {
        if (current) setAdvances(found);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [characterId, refreshKey, reloads]);

  if (advances.length === 0) return null;

  const latestId = advances[advances.length - 1].id;
  const mayUndo = (advance: CharacterAdvance) =>
    campaignId ? isGm : isOwner && advance.id === latestId;

  const handleUndo = (advance: CharacterAdvance) => {
    confirm({
      title: "Undo this advance?",
      description:
        `${advance.assetName} is removed, ${advance.xp} XP comes back and ` +
        "the assets it advanced from are open again" +
        (campaignId ? ", and a note is posted to the campaign." : "."),
      confirmationText: "Undo advance",
      confirmationButtonProps: {
        variant: "contained",
        color: "error",
        sx: ADVANCE_TOUCH_SX,
      },
      cancellationButtonProps: { sx: ADVANCE_TOUCH_SX },
    })
      .then(() => {
        setBusy(true);
        return undoCharacterAdvance({ advanceId: advance.id })
          .catch(() => {})
          .finally(() => {
            setBusy(false);
            setReloads((count) => count + 1);
          });
      })
      .catch(() => {});
  };

  return (
    <Stack spacing={1} aria-label={"Advances made"} role={"list"}>
      {advances.map((advance) => (
        <Box
          key={advance.id}
          role={"listitem"}
          display={"flex"}
          flexWrap={"wrap"}
          alignItems={"center"}
          justifyContent={"space-between"}
          gap={1}
        >
          <Typography variant={"body2"}>
            Advanced to {advance.assetName} ({advance.xp} XP)
          </Typography>
          {mayUndo(advance) && (
            <Button
              variant={"outlined"}
              color={"inherit"}
              disabled={busy}
              sx={ADVANCE_TOUCH_SX}
              aria-label={`Undo advance to ${advance.assetName}`}
              onClick={() => handleUndo(advance)}
            >
              Undo
            </Button>
          )}
        </Box>
      ))}
    </Stack>
  );
}
