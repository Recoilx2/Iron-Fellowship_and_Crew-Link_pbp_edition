import { LoadingButton } from "@mui/lab";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import SaveIcon from "@mui/icons-material/Save";
import { useNavigate } from "react-router-dom";
import { CAMPAIGN_ROUTES, constructCampaignSheetPath } from "../../routes";
import { useStore } from "stores/store";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { CampaignTypeChooser } from "components/features/campaigns/CampaignTypeChooser";
import {
  list as listRulesets,
  RulesetCatalogueEntry,
} from "data/rulesetCatalogue";
import { logError } from "functions/errorReference";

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
  // that have a row in the rulesets table.
  const [rulesetId, setRulesetId] = useState<string>("classic");
  const [rulesets, setRulesets] = useState<RulesetCatalogueEntry[]>([]);
  // A failed catalogue read must show as a failure here, not as an empty
  // picker the user cannot tell apart from having no rulesets (#455).
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoadFailed(false);
    listRulesets()
      .then((entries) => {
        if (cancelled) {
          return;
        }
        const withRows = entries.filter((entry) => entry.hasRow);
        setRulesets(withRows);
        setLoadFailed(false);
        setRulesetId((current) =>
          withRows.some((entry) => entry.id === current)
            ? current
            : withRows.find((entry) => entry.id === "classic")?.id ??
              withRows[0]?.id ??
              current,
        );
      })
      .catch((e) => {
        logError("CreateCampaignDialog", e);
        if (!cancelled) {
          setLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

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
        <Typography
          variant={"subtitle1"}
          component={"p"}
          display={"block"}
          sx={{ mt: 2, mb: 1 }}
        >
          Ruleset
        </Typography>
        <TextField
          select
          label={"Ruleset"}
          value={rulesetId}
          onChange={(evt) => setRulesetId(evt.target.value)}
          sx={{ mt: 1 }}
          fullWidth
        >
          {rulesets.map((ruleset) => (
            <MenuItem key={ruleset.id} value={ruleset.id}>
              {ruleset.name}
            </MenuItem>
          ))}
        </TextField>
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
          disabled={loadFailed}
          onClick={() => handleCreate()}
        >
          Create
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}
