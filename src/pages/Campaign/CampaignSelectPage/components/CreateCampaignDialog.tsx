import { LoadingButton } from "@mui/lab";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from "@mui/material";
import { useState } from "react";
import SaveIcon from "@mui/icons-material/Save";
import { useNavigate } from "react-router-dom";
import { CAMPAIGN_ROUTES, constructCampaignSheetPath } from "../../routes";
import { useStore } from "stores/store";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { CampaignTypeChooser } from "components/features/campaigns/CampaignTypeChooser";
import { useRulesetCatalogue } from "hooks/useRulesetCatalogue";
import { RulesetPicker } from "components/features/rulesets/RulesetPicker";
import {
  startFromPlayset,
  PlaysetImageCopy,
} from "api-calls/playsets/startFromPlayset";
import { copyPlaysetStartImages } from "api-calls/playsets/copyPlaysetStartImages";
import { logError } from "functions/errorReference";

/** A started campaign whose images did not all copy yet (#373): the
 *  GM stays in this form (Cancel and dialog dismissal — Escape or a
 *  backdrop click — are unavailable while incomplete, so the start
 *  cannot be abandoned with its read grant still open), is told
 *  which images are missing, and Retry copies only those before
 *  landing on the campaign. */
interface PendingImageCopy {
  campaignId: string;
  playsetStartId: string;
  failedCopies: PlaysetImageCopy[];
}

function imageFileName(path: string): string {
  return path.split("/").pop() ?? path;
}

export interface CreateCampaignDialogProps {
  open: boolean;
  handleClose: () => void;
  /** When set (#391), Create starts a campaign from this playset,
   * copying it into a new world (#371), instead of an empty campaign. */
  playsetId?: string;
}

export function CreateCampaignDialog(props: CreateCampaignDialogProps) {
  const { open, handleClose, playsetId } = props;
  const navigate = useNavigate();

  const createCampaign = useStore((store) => store.campaigns.createCampaign);
  const [loading, setLoading] = useState(false);
  const [label, setLabel] = useState<string>("");
  const [type, setType] = useState<CampaignType>(CampaignType.Guided);
  // The picker starts on classic (#305) and lists only catalogue entries
  // that have a row in the rulesets table. A failed catalogue read must
  // show as a failure here, not as an empty picker the user cannot tell
  // apart from having no rulesets (#455), and Create stays disabled
  // until the first read settles, so a click in that window cannot file
  // the picker's classic default (#523, as in the create-expansion
  // dialog, #304).
  const {
    entries: rulesets,
    loadFailed,
    pickedId: rulesetId,
    setPickedId: setRulesetId,
  } = useRulesetCatalogue({ enabled: open, hasRowOnly: true });

  const [pendingCopy, setPendingCopy] = useState<PendingImageCopy | null>(
    null
  );

  const copyImagesAndLand = async (pending: PendingImageCopy) => {
    setLoading(true);
    try {
      const result = await copyPlaysetStartImages({
        playsetStartId: pending.playsetStartId,
        imageCopies: pending.failedCopies,
      });
      if (result.completed) {
        setPendingCopy(null);
        navigate(
          constructCampaignSheetPath(pending.campaignId, CAMPAIGN_ROUTES.SHEET)
        );
      } else {
        setPendingCopy({ ...pending, failedCopies: result.failedCopies });
      }
    } catch (e) {
      logError("CreateCampaignDialog", e);
      // The copy attempt itself blew up before reporting per-image
      // failures: offer the same copies again rather than landing
      // on a campaign whose images may be missing.
      setPendingCopy(pending);
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (pendingCopy) {
      await copyImagesAndLand(pendingCopy);
      return;
    }
    setLoading(true);
    try {
      if (!playsetId) {
        const campaignId = await createCampaign(label, type, rulesetId);
        navigate(constructCampaignSheetPath(campaignId, CAMPAIGN_ROUTES.SHEET));
        return;
      }
      const started = await startFromPlayset({
        playsetId,
        campaignName: label,
        campaignType: type,
        rulesetId,
      });
      await copyImagesAndLand({
        campaignId: started.campaignId,
        playsetStartId: started.playsetStartId,
        failedCopies: started.imageCopies,
      });
    } catch {
      handleClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={loading || pendingCopy ? undefined : handleClose}
      maxWidth={"sm"}
      fullWidth
    >
      <DialogTitle>Create a Campaign</DialogTitle>
      <DialogContent>
        <TextField
          label={"Campaign Name"}
          value={label}
          onChange={(evt) => setLabel(evt.target.value)}
          disabled={pendingCopy !== null}
          sx={{ mt: 1 }}
        />
        <Typography
          variant={"subtitle1"}
          component={"p"}
          display={"block"}
          sx={{ mt: 2, mb: 1 }}
        >
          Campaign Type
        </Typography>
        <CampaignTypeChooser type={type} onChange={setType} />
        <RulesetPicker
          rulesetId={rulesetId}
          rulesets={rulesets ?? []}
          onChange={setRulesetId}
          sx={{ mt: 1 }}
          heading={
            <Typography
              variant={"subtitle1"}
              component={"p"}
              display={"block"}
              sx={{ mt: 2, mb: 1 }}
            >
              Ruleset
            </Typography>
          }
        />
        {loadFailed && (
          <Alert severity={"error"} sx={{ mt: 2 }}>
            Error loading your rulesets.
          </Alert>
        )}
        {pendingCopy && (
          <Alert severity={"error"} sx={{ mt: 2 }}>
            {pendingCopy.failedCopies.length > 0
              ? `These images did not copy yet: ${[
                  ...new Set(
                    pendingCopy.failedCopies.map((copy) =>
                      imageFileName(copy.targetPath)
                    )
                  ),
                ].join(", ")}.`
              : "The images copied, but recording that didn't finish."}{" "}
            Retry copies only what is missing.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button
          color={"inherit"}
          disabled={loading || pendingCopy !== null}
          onClick={() => handleClose()}
        >
          Cancel
        </Button>
        <LoadingButton
          endIcon={<SaveIcon />}
          loading={loading}
          loadingPosition={"end"}
          variant={"contained"}
          disabled={loadFailed || rulesets === null}
          onClick={() => handleCreate()}
        >
          {pendingCopy ? "Retry" : "Create"}
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}
