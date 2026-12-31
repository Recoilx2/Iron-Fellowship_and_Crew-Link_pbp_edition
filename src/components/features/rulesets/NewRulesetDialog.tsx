import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from "@mui/material";
import { LoadingButton } from "@mui/lab";
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";
import { useIsMobile } from "hooks/useIsMobile";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";

export interface NewRulesetDialogProps {
  open: boolean;
  /** Every ruleset the Rulesets page lists, to start from. */
  entries: RulesetCatalogueEntry[];
  /** The signed-in user, whose own rulesets are grouped as "Yours". */
  uid: string | null;
  /**
   * Makes the new ruleset from the chosen one under the name the person
   * typed (trimmed, never blank). The dialog stays open, with Create
   * busy, until this settles; a rejection shows `failureText` and keeps
   * the dialog open to retry.
   */
  onCreate: (source: RulesetCatalogueEntry, name: string) => Promise<void>;
  onClose: () => void;
  /** Shown when `onCreate` rejects: generic wording plus the "ref:" code. */
  failureText?: string;
}

interface Group {
  label: string;
  entries: RulesetCatalogueEntry[];
}

/** The start-from choices in the order the dialog shows them. */
function groupEntries(
  entries: RulesetCatalogueEntry[],
  uid: string | null
): Group[] {
  const groups: Group[] = [
    {
      label: "Built-in",
      entries: entries.filter((entry) => entry.source !== "user"),
    },
    {
      label: "Yours",
      entries: entries.filter(
        (entry) => entry.source === "user" && entry.creator === uid
      ),
    },
    {
      label: "Other GMs'",
      entries: entries.filter(
        (entry) => entry.source === "user" && entry.creator !== uid
      ),
    },
  ];
  return groups.filter((group) => group.entries.length > 0);
}

/**
 * Asks which ruleset to start from and what to name the new one (#735),
 * so a new ruleset never stays "Copy of Ironsworn". "Start from" is a
 * list of whole-row choices grouped Built-in, Yours and Other GMs'; the
 * first built-in one is chosen to begin with. Create stays off while
 * the name is blank or only spaces. It owns no copying itself: the
 * caller's `onCreate` does the work and, on success, closes the dialog.
 * Full screen on a phone, with Cancel and Create in a bar that stays in
 * view while the list scrolls.
 */
export function NewRulesetDialog(props: NewRulesetDialogProps) {
  const { open, entries, uid, onCreate, onClose, failureText } = props;

  const isMobile = useIsMobile();
  const titleId = useId();
  const startFromId = useId();
  const groups = groupEntries(entries, uid);
  const firstChoice = groups[0]?.entries[0]?.id ?? "";

  const [sourceId, setSourceId] = useState(firstChoice);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (open) {
      setSourceId(firstChoice);
      setName("");
      setFailed(false);
    }
    // The choice resets each time the dialog opens, not when the list
    // behind it reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const trimmed = name.trim();
  const source = entries.find((entry) => entry.id === sourceId);

  const handleSubmit = async (evt: FormEvent) => {
    evt.preventDefault();
    if (!trimmed || !source || creating) {
      return;
    }
    setCreating(true);
    setFailed(false);
    try {
      await onCreate(source, trimmed);
    } catch {
      setFailed(true);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={creating ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth={"sm"}
      fullScreen={isMobile}
      PaperProps={{
        component: "form",
        onSubmit: handleSubmit,
        sx: { display: "flex", flexDirection: "column" },
      }}
    >
      <DialogTitleWithCloseButton onClose={onClose} titleId={titleId}>
        New ruleset
      </DialogTitleWithCloseButton>
      <DialogContent dividers>
        {failed && failureText && (
          <Alert severity={"error"} sx={{ mb: 2 }}>
            {failureText}
          </Alert>
        )}
        <Typography variant={"subtitle2"} component={"p"} id={startFromId}>
          Start from
        </Typography>
        <RadioGroup
          aria-labelledby={startFromId}
          value={sourceId}
          onChange={(evt) => setSourceId(evt.target.value)}
        >
          {groups.map((group) => {
            const groupId = `${startFromId}-${group.label}`;
            return (
              <Box
                key={group.label}
                role={"group"}
                aria-labelledby={groupId}
                sx={{ mt: 1 }}
              >
                <Typography
                  variant={"overline"}
                  color={"text.secondary"}
                  component={"p"}
                  id={groupId}
                >
                  {group.label}
                </Typography>
                {group.entries.map((entry) => (
                  <FormControlLabel
                    key={entry.id}
                    value={entry.id}
                    control={<Radio />}
                    label={entry.name}
                    sx={{
                      display: "flex",
                      width: "100%",
                      m: 0,
                      minHeight: 44,
                      pr: 1,
                      borderRadius: 1,
                      "&:hover": { bgcolor: "action.hover" },
                      "& .MuiFormControlLabel-label": {
                        overflowWrap: "anywhere",
                      },
                    }}
                  />
                ))}
              </Box>
            );
          })}
        </RadioGroup>
        <TextField
          fullWidth
          label={"Ruleset name"}
          value={name}
          onChange={(evt) => setName(evt.target.value)}
          margin={"normal"}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color={"inherit"} disabled={creating}>
          Cancel
        </Button>
        <LoadingButton
          type={"submit"}
          variant={"contained"}
          loading={creating}
          disabled={!trimmed || !source}
        >
          Create
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}
