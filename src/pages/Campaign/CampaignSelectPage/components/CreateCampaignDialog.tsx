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

export interface CreateCampaignDialogProps {
  open: boolean;
  handleClose: () => void;
}

export function CreateCampaignDialog(props: CreateCampaignDialogProps) {
  const { open, handleClose } = props;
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

  const handleCreate = () => {
    setLoading(true);
    createCampaign(label, type, rulesetId)
      .then((campaignId) => {
        navigate(constructCampaignSheetPath(campaignId, CAMPAIGN_ROUTES.SHEET));
      })
      .catch(() => {
        handleClose();
      })
      .finally(() => {
        setLoading(false);
      });
  };

  return (
    <Dialog open={open} onClose={() => handleClose} maxWidth={"sm"} fullWidth>
      <DialogTitle>Create a Campaign</DialogTitle>
      <DialogContent>
        <TextField
          label={"Campaign Name"}
          value={label}
          onChange={(evt) => setLabel(evt.target.value)}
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
      </DialogContent>
      <DialogActions>
        <Button
          color={"inherit"}
          disabled={loading}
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
          Create
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}
