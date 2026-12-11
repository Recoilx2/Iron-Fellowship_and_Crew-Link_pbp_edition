import {
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { CharacterList } from "components/features/characters/CharacterList";
import { Link } from "react-router-dom";
import { constructCharacterCreateInCampaignUrl } from "pages/Character/routes";
import { findActiveCampaignCharacter } from "functions/isActiveCampaignCharacter";
import { useStore } from "stores/store";
import { useId, useState } from "react";

export interface AddCharacterDialogProps {
  open: boolean;
  handleClose: () => void;
  campaignId: string;
}

export function AddCharacterDialog(props: AddCharacterDialogProps) {
  const { open, handleClose, campaignId } = props;

  const characters = useStore((store) => store.characters.characterMap);
  const currentUserUid = useStore((store) => store.auth.uid);
  const isLoading = useStore((store) => store.characters.loading);
  const campaignRulesetId = useStore(
    (store) => store.campaigns.campaignMap[campaignId]?.rulesetId
  );

  // A campaign only offers characters that play by its ruleset (#302):
  // the database refuses the join for any other ruleset, so a mismatched
  // character is not listed at all. While the campaign's ruleset is not
  // known yet, nothing is offered either.
  const listedCharacters = Object.fromEntries(
    Object.entries(characters).filter(
      ([, character]) =>
        !!campaignRulesetId && character.rulesetId === campaignRulesetId
    )
  );
  const hasListedCharacters = Object.keys(listedCharacters).length > 0;

  const addCharacterToCampaign = useStore(
    (store) => store.campaigns.currentCampaign.addCharacter
  );
  const [addCharacterLoading, setAddCharacterLoading] = useState(false);
  // Names the dialog with its title alone, not the close button beside it.
  const titleId = useId();
  const titleBarId = useId();

  const addCharacter = (characterId: string) => {
    setAddCharacterLoading(true);
    addCharacterToCampaign(characterId).finally(() => {
      setAddCharacterLoading(false);
      handleClose();
    });
  };

  // At most one active character per player per campaign (#127): the
  // player's active character in this campaign is the active one, and
  // choosing another retires it and makes the new one active.
  const activeCharacterId = findActiveCampaignCharacter(
    characters,
    currentUserUid,
    campaignId
  )?.[0];
  const activeCharacter = activeCharacterId
    ? characters[activeCharacterId]
    : undefined;

  return (
    <Dialog open={open} onClose={() => handleClose()} aria-labelledby={titleId}>
      <DialogTitle
        id={titleBarId}
        component={"div"}
        display={"flex"}
        justifyContent={"space-between"}
        alignItems={"center"}
      >
        <Typography component={"h2"} variant={"inherit"} id={titleId}>
          Add Character
        </Typography>
        <IconButton
          aria-label={"Close Dialog"}
          onClick={() => handleClose()}
          disabled={addCharacterLoading}
          sx={{ ml: 2 }}
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        {hasListedCharacters && (
          <Typography
            sx={{ mb: 1 }}
            color={(theme) => theme.palette.text.secondary}
          >
            {activeCharacter
              ? `${activeCharacter.name} is your active character in this campaign. Choosing another retires ${activeCharacter.name} and makes the new character active.`
              : "Add an existing character"}
          </Typography>
        )}
        {!isLoading && (
          <CharacterList
            characters={listedCharacters}
            maxColumns={1}
            actions={(characterId) => {
              if (characterId === activeCharacterId) {
                return <Button disabled>Active</Button>;
              }
              const inThisCampaign =
                characters[characterId].campaignId === campaignId;
              const inOtherCampaign =
                !!characters[characterId].campaignId && !inThisCampaign;
              if (inThisCampaign) {
                return <Button disabled>In campaign</Button>;
              }
              return (
                <Button
                  disabled={inOtherCampaign || addCharacterLoading}
                  onClick={() => addCharacter(characterId)}
                >
                  {inOtherCampaign
                    ? "Selected"
                    : activeCharacter
                      ? "Swap"
                      : "Select"}
                </Button>
              );
            }}
          />
        )}
        {hasListedCharacters && <Divider sx={{ my: 3 }}>OR</Divider>}
        <Box
          display={"flex"}
          alignItems={"center"}
          justifyContent={"center"}
          mt={2}
        >
          <Button
            variant={"contained"}
            component={Link}
            to={constructCharacterCreateInCampaignUrl(campaignId)}
            disabled={addCharacterLoading}
          >
            Create New Character
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  );
}
