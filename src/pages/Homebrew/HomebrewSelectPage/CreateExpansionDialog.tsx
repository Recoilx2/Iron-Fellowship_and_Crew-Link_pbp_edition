import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  TextField,
  Typography,
} from "@mui/material";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";
import { RulesetPicker } from "components/features/rulesets/RulesetPicker";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { load as loadRuleset } from "data/rulesetCatalogue";
import { useRulesetCatalogue } from "hooks/useRulesetCatalogue";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "stores/store";
import { constructHomebrewEditorPath } from "../routes";
import { PackageTypes } from "api-calls/homebrew/_homebrewCollection.type";
import { logError } from "functions/errorReference";

export interface CreateExpansionDialogProps {
  open: boolean;
  onClose: () => void;
  ids: string[];
}

export function CreateExpansionDialog(props: CreateExpansionDialogProps) {
  const { open, onClose, ids } = props;

  const navigate = useNavigate();

  const [collectionName, setCollectionName] = useState("");
  const [error, setError] = useState<string>();

  const uid = useStore((store) => store.auth.uid);

  // The collection is made for a picked ruleset, not the site's (#304):
  // the picker lists the catalogue's rulesets with a row, as the
  // create-campaign picker does (#305). A failed catalogue read shows
  // as a failure here, not as a picker silently stuck on classic (#455).
  const {
    entries: rulesets,
    loadFailed,
    pickedId,
    setPickedId,
  } = useRulesetCatalogue({ enabled: open, hasRowOnly: true });

  const createExpansion = useStore((store) => store.homebrew.createExpansion);

  const handleCreate = () => {
    let idSlug: string = "";
    try {
      idSlug = convertIdPart(collectionName);
    } catch (e) {
      logError("CreateExpansionDialog", e);
      setError(
        "Failed to convert name to an id. Make sure you have at least three letters in your collection name."
      );
      return;
    }
    if (ids.includes(idSlug)) {
      setError(`ID ${idSlug} is already taken. Please change the package name`);
      return;
    }
    // The collection files the picked ruleset's Datasworn id, not its
    // catalogue id (#299, #272): the expansion it builds declares that
    // Datasworn id as its ruleset, while a copied ruleset's catalogue
    // id names no Datasworn package.
    loadRuleset(pickedId)
      .then((loaded) =>
        createExpansion({
          id: idSlug,
          type: PackageTypes.Expansion,
          title: collectionName,
          creator: uid,
          editors: [uid],
          rulesetId: loaded.package._id,
        }),
      )
      .then((id) => {
        onClose();
        navigate(constructHomebrewEditorPath(id));
      })
      .catch((e) => {
        logError("CreateExpansionDialog", e);
        setError("Failed to create the expansion. Please try again.");
      });
  };

  return (
    <Dialog open={open} onClose={onClose}>
      <DialogTitleWithCloseButton onClose={onClose}>
        Create Expansion Collection
      </DialogTitleWithCloseButton>
      <DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        <TextField
          sx={{ mt: 1 }}
          label={"Collection Name"}
          value={collectionName}
          onChange={(evt) => setCollectionName(evt.currentTarget.value)}
        />
        <RulesetPicker
          rulesetId={pickedId}
          rulesets={rulesets ?? []}
          onChange={setPickedId}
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
          <Alert severity="error" sx={{ mt: 1 }}>
            Error loading your rulesets.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button color={"inherit"} onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant={"contained"}
          onClick={handleCreate}
          disabled={loadFailed}
        >
          Create Expansion
        </Button>
      </DialogActions>
    </Dialog>
  );
}
