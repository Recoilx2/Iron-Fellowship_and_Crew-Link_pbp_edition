import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Typography,
} from "@mui/material";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";

export interface TokenCharacterOption {
  id: string;
  name: string;
}

export interface PlaceTokenChooserDialogProps {
  open: boolean;
  onClose: () => void;
  characters: TokenCharacterOption[];
  onCharacterSelected: (characterId: string) => void;
}

export function PlaceTokenChooserDialog(props: PlaceTokenChooserDialogProps) {
  const { open, onClose, characters, onCharacterSelected } = props;

  return (
    <Dialog open={open} onClose={onClose} maxWidth={"sm"} fullWidth>
      <DialogTitleWithCloseButton onClose={onClose}>
        Place a Character Token
      </DialogTitleWithCloseButton>
      <DialogContent>
        {characters.length === 0 ? (
          <Typography>No characters in this campaign yet.</Typography>
        ) : (
          <List>
            {characters.map((character) => (
              <ListItem key={character.id} disablePadding>
                <ListItemButton
                  onClick={() => onCharacterSelected(character.id)}
                >
                  <ListItemText primary={character.name} />
                </ListItemButton>
              </ListItem>
            ))}
          </List>
        )}
      </DialogContent>
      <DialogActions>
        <Button color={"inherit"} onClick={onClose}>
          Cancel
        </Button>
      </DialogActions>
    </Dialog>
  );
}
