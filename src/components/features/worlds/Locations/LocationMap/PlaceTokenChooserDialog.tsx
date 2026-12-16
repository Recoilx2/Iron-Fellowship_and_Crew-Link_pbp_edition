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

export type TokenNpcOption = TokenCharacterOption;

export interface PlaceTokenChooserDialogProps {
  open: boolean;
  onClose: () => void;
  characters: TokenCharacterOption[];
  onCharacterSelected: (characterId: string) => void;
  npcs?: TokenNpcOption[];
  onNpcSelected?: (npcId: string) => void;
  /** Offers the campaign's one party token (GMs only; the caller decides). */
  onPartySelected?: () => void;
}

export function PlaceTokenChooserDialog(props: PlaceTokenChooserDialogProps) {
  const {
    open,
    onClose,
    characters,
    onCharacterSelected,
    npcs = [],
    onNpcSelected,
    onPartySelected,
  } = props;
  const npcOptions = onNpcSelected ? npcs : [];

  return (
    <Dialog open={open} onClose={onClose} maxWidth={"sm"} fullWidth>
      <DialogTitleWithCloseButton onClose={onClose}>
        Place a Token
      </DialogTitleWithCloseButton>
      <DialogContent>
        {characters.length === 0 &&
        npcOptions.length === 0 &&
        !onPartySelected ? (
          <Typography>No characters or NPCs to place yet.</Typography>
        ) : (
          <>
            {characters.length > 0 && (
              <>
                <Typography variant={"subtitle1"}>Characters</Typography>
                <TokenOptionList
                  options={characters}
                  onSelected={onCharacterSelected}
                />
              </>
            )}
            {npcOptions.length > 0 && onNpcSelected && (
              <>
                <Typography variant={"subtitle1"}>NPCs</Typography>
                <TokenOptionList
                  options={npcOptions}
                  onSelected={onNpcSelected}
                />
              </>
            )}
            {onPartySelected && (
              <>
                <Typography variant={"subtitle1"}>Party</Typography>
                <TokenOptionList
                  options={[{ id: "party", name: "Party" }]}
                  onSelected={() => onPartySelected()}
                />
              </>
            )}
          </>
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

function TokenOptionList(props: {
  options: TokenCharacterOption[];
  onSelected: (id: string) => void;
}) {
  const { options, onSelected } = props;
  return (
    <List>
      {options.map((option) => (
        <ListItem key={option.id} disablePadding>
          <ListItemButton onClick={() => onSelected(option.id)}>
            <ListItemText primary={option.name} />
          </ListItemButton>
        </ListItem>
      ))}
    </List>
  );
}
