import { Alert, Box, FormControlLabel, Switch, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { shownReference } from "functions/errorReference";

export interface PlaysetShareSwitchProps {
  shared: boolean;
  isCreator: boolean;
  onSave?: (shared: boolean) => Promise<void> | void;
}

const SHARED_LINE =
  "Other GMs can see this adventure and start campaigns from it, and the campaigns they start can read its book and pictures.";
const NOT_SHARED_LINE = "Campaigns already started from it keep working.";

/**
 * The adventure page's share switch (#829), in the Rules and filters
 * section under the suggested ruleset field. Only the creator sees
 * it: saving on change through the adventure update call decides
 * whether other GMs on the server may see the adventure and start
 * campaigns from it (the row rules alone govern that visibility).
 * A failed save turns the switch back and shows the generic message
 * with its "ref:" code, never the underlying error.
 */
export function PlaysetShareSwitch(props: PlaysetShareSwitchProps) {
  const [shared, setShared] = useState(props.shared);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    setShared(props.shared);
  }, [props.shared]);

  if (!props.isCreator) {
    return null;
  }

  const handleChange = async (next: boolean) => {
    setShared(next);
    setFailure(null);
    try {
      await props.onSave?.(next);
    } catch (e) {
      setShared(props.shared);
      setFailure(
        `Failed to update adventure. (ref: ${shownReference(e)})`
      );
    }
  };

  return (
    <Box>
      <FormControlLabel
        sx={{ width: "100%", minHeight: 44, m: 0 }}
        control={
          <Switch
            checked={shared}
            onChange={(event) => void handleChange(event.target.checked)}
            inputProps={{
              "aria-label": "Share with other GMs on this server",
            }}
          />
        }
        label={"Share with other GMs on this server"}
      />
      <Typography variant={"body2"} color={"text.secondary"} sx={{ mt: 1 }}>
        {shared ? SHARED_LINE : NOT_SHARED_LINE}
      </Typography>
      {failure && (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {failure}
        </Alert>
      )}
    </Box>
  );
}
