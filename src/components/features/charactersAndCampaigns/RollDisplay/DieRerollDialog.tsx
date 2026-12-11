import { useHide3dDice } from "hooks/useHide3dDice";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";
import { D10Icon } from "assets/D10Icon";
import { D6Icon } from "assets/D6Icon";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";
import { StatRoll } from "types/DieRolls.type";
import { RollDisplay } from "./RollDisplay";
import React, { useState } from "react";
import { getRolls } from "stores/appState/useRoller";
import { scoreStatRoll } from "stores/appState/rollers/scoreStatRoll";
import { rulesetSourceFromRules } from "config/rulesetSettings";
import { useSnackbar } from "providers/SnackbarProvider";
import { useStore } from "stores/store";

export interface DieRerollDialogProps {
  open: boolean;
  handleClose: () => void;
  rollId: string;
  roll: StatRoll;
}

export function DieRerollDialog(props: DieRerollDialogProps) {
  const { open, handleClose, roll, rollId } = props;

  const momentum = useStore(
    (store) => store.characters.currentCharacter.currentCharacter?.momentum ?? 0
  );

  // The store's current ruleset, as `RollDisplay` reads it below: no loaded
  // ruleset reads every setting's default. Passed to `scoreStatRoll` so the
  // reroll is scored with the same `actionTotalCap` (and negative-momentum
  // setting) the card displays, and re-scores if the ruleset changes.
  const rules = useStore((store) => store.rules);
  const ruleset = rules.baseRuleset
    ? rulesetSourceFromRules(rules)
    : undefined;

  const { info } = useSnackbar();
  const updateRoll = useStore((store) => store.gameLog.updateRoll);
  const [loading, setLoading] = useState(false);

  const [action, setAction] = useState(roll.action);
  const [challenge1, setChallenge1] = useState(roll.challenge1);
  const [challenge2, setChallenge2] = useState(roll.challenge2);

  const { result, matchedNegativeMomentum } = scoreStatRoll(
    {
      action,
      modifier: roll.modifier,
      adds: roll.adds,
      challenge1,
      challenge2,
      momentum,
    },
    ruleset,
  );
  const updatedRoll: StatRoll = {
    ...roll,
    action,
    challenge1,
    challenge2,
    result,
    matchedNegativeMomentum,
  };

  const hide3dDice = useHide3dDice();

  const theme = useTheme();

  const handleRoll = async (
    setter: React.Dispatch<React.SetStateAction<number>>,
    type: "challenge" | "action"
  ) => {
    const roll = type === "challenge"
      ? await getRolls(1, 0, theme, hide3dDice)
      : await getRolls(0, 1, theme, hide3dDice);
    setter(roll[0].value);
    info(`Rerolled ${type} die for a new value of ${roll[0].value}`);
  };

  const handleSave = () => {
    setLoading(true);
    updateRoll(rollId, updatedRoll)
      .then(() => {
        setLoading(false);
        handleClose();
      })
      .catch(() => {
        setLoading(false);
      });
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      onClick={(evt) => evt.stopPropagation()}
    >
      <DialogTitleWithCloseButton onClose={handleClose}>
        Reroll{" "}
        {roll.moveName
          ? `${roll.moveName} (${
              roll.rollLabel.charAt(0).toLocaleUpperCase() +
              roll.rollLabel.slice(1)
            })`
          : roll.rollLabel}
      </DialogTitleWithCloseButton>
      <DialogContent>
        <Stack
          spacing={1}
          sx={{
            "&>div": {
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderRadius: 1,
              bgcolor: "background.paperInlay",
              px: 1,
              py: 1,
              "&>div": {
                display: "flex",
                alignItems: "center",
                "& svg": {
                  color: "text.secondary",
                },
              },
            },
          }}
        >
          <Box>
            <Box>
              <D6Icon />
              <Typography variant={"h6"} component={"span"} ml={1}>
                {action}
              </Typography>
            </Box>
            <Button onClick={() => handleRoll(setAction, "action")}>
              Reroll
            </Button>
          </Box>
          <Box>
            <Box>
              <D10Icon />
              <Typography variant={"h6"} component={"span"} ml={1}>
                {challenge1}
              </Typography>
            </Box>
            <Button onClick={() => handleRoll(setChallenge1, "challenge")}>
              Reroll
            </Button>
          </Box>
          <Box>
            <Box>
              <D10Icon />
              <Typography variant={"h6"} component={"span"} ml={1}>
                {challenge2}
              </Typography>
            </Box>
            <Button onClick={() => handleRoll(setChallenge2, "challenge")}>
              Reroll
            </Button>
          </Box>
        </Stack>
        <Box mt={4}>
          <Typography variant={"h6"} component={"p"}>
            Result
          </Typography>
          <RollDisplay roll={updatedRoll} isExpanded />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button color={"inherit"} onClick={handleClose} disabled={loading}>
          Cancel
        </Button>
        <Button
          variant={"contained"}
          color={"primary"}
          onClick={handleSave}
          disabled={loading}
        >
          Save Roll
        </Button>
      </DialogActions>
    </Dialog>
  );
}
