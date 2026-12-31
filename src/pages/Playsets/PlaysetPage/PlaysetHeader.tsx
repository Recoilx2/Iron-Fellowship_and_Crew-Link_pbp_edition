import {
  Box,
  Button,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import EditIcon from "@mui/icons-material/Edit";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { FormFrame } from "components/shared/FormFrame";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";
import { basePaths, BASE_ROUTES } from "routes";
import { constructCampaignNewPath } from "pages/Campaign/routes";
import { constructPlaysetBuilderPath } from "../routes";

export interface PlaysetHeaderProps {
  playset: PlaysetTableRow;
  isCreator: boolean;
  deleting: boolean;
  onDelete: () => void;
  /** Saves the name and description edited through the pencil (#734). */
  onSaveDetails: (fields: { name: string; description: string }) => void;
  /** Shows Start campaign, opening the New campaign steps for this
   * adventure (#746); set for any signed-in user, creator or not. */
  canStartCampaign?: boolean;
  /** The creator's adventure is still empty (#748): Start campaign
   * is disabled and says to add something first, so Add person in
   * the empty-state panel is the page's filled action instead. */
  isEmptyAdventure?: boolean;
  /** Opens the export dialog for this playset (#385); shown to the
   * creator only, like the other creator actions. */
  onExport?: () => void;
}

/**
 * The adventure page's header (#734, audit F16/F18): a back link to
 * the adventures list, the "Adventure" kicker, the adventure's name
 * as the heading with its description as the subtitle under it, and
 * its actions. Start campaign is the one filled primary, except on
 * the creator's still-empty adventure (#748), where it is disabled
 * outlined and says to add something first; Open
 * builder is outlined for the creator; Export and (apart, in red)
 * Delete live in the "More actions" menu. The creator's pencil
 * opens the name and description for editing in a dialog and saves
 * both through the existing update call.
 */
export function PlaysetHeader(props: PlaysetHeaderProps) {
  const {
    playset,
    isCreator,
    deleting,
    onDelete,
    onSaveDetails,
    canStartCampaign,
    isEmptyAdventure,
    onExport,
  } = props;

  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [draftName, setDraftName] = useState(playset.name);
  const [draftDescription, setDraftDescription] = useState(
    playset.description
  );

  const openEditDialog = () => {
    setDraftName(playset.name);
    setDraftDescription(playset.description);
    setEditOpen(true);
  };

  const saveDetails = () => {
    // A blank name never saves: the saved name stands and only the
    // description goes through (updatePlayset refuses a blank name).
    onSaveDetails({
      name: draftName.trim() || playset.name,
      description: draftDescription,
    });
    setEditOpen(false);
  };

  const hasActions = Boolean(canStartCampaign || isCreator);

  return (
    <>
      <PageHeader>
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 2,
            width: "100%",
          }}
        >
          <Box
            sx={{
              minWidth: 0,
              flexGrow: 1,
              flexBasis: { xs: "100%", sm: "auto" },
            }}
          >
            <Button
              component={Link}
              to={basePaths[BASE_ROUTES.PLAYSETS]}
              startIcon={<ArrowBackIcon />}
              color={"inherit"}
              sx={{ minHeight: 44, minWidth: 44, px: 0 }}
            >
              Adventures
            </Button>
            <Typography
              variant={"overline"}
              component={"p"}
              color={"inherit"}
              sx={{ display: "block", lineHeight: 1.4, opacity: 0.75 }}
            >
              Adventure
            </Typography>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <Typography
                variant={"h4"}
                component={"h1"}
                fontFamily={(theme) => theme.fontFamilyTitle}
                sx={{ minWidth: 0, overflowWrap: "anywhere" }}
              >
                {playset.name}
              </Typography>
              {isCreator && (
                <IconButton
                  aria-label={"Edit name and description"}
                  onClick={openEditDialog}
                  sx={{ minWidth: 44, minHeight: 44, flexShrink: 0 }}
                >
                  <EditIcon />
                </IconButton>
              )}
            </Box>
            {playset.description && (
              <Typography
                variant={"body1"}
                sx={{ mt: 0.5, overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}
              >
                {playset.description}
              </Typography>
            )}
          </Box>
          {hasActions && (
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 1,
                alignSelf: { xs: "stretch", sm: "center" },
                width: { xs: "100%", sm: "auto" },
              }}
            >
              {canStartCampaign &&
                (isEmptyAdventure ? (
                  <Box
                    sx={{
                      flexGrow: { xs: 1, sm: 0 },
                      flexBasis: { xs: "100%", sm: "auto" },
                    }}
                  >
                    <Button
                      disabled
                      variant={"outlined"}
                      aria-label={"Start campaign"}
                      fullWidth
                    >
                      Start campaign
                    </Button>
                    <Typography
                      variant={"body2"}
                      color={"text.secondary"}
                      sx={{ mt: 0.5 }}
                    >
                      {
                        "Add something to this adventure before starting a campaign"
                      }
                    </Typography>
                  </Box>
                ) : (
                  <Button
                    component={Link}
                    to={constructCampaignNewPath({ adventure: playset.id })}
                    variant={"contained"}
                    aria-label={"Start campaign"}
                    sx={{
                      flexGrow: { xs: 1, sm: 0 },
                      flexBasis: { xs: "100%", sm: "auto" },
                    }}
                  >
                    Start campaign
                  </Button>
                ))}
              {isCreator && (
                <Button
                  component={Link}
                  to={constructPlaysetBuilderPath(playset.id)}
                  variant={"outlined"}
                  color={"inherit"}
                  aria-label={`Open builder for ${playset.name}`}
                  sx={{ flexGrow: { xs: 1, sm: 0 } }}
                >
                  Open builder
                </Button>
              )}
              {isCreator && (
                <>
                  <IconButton
                    aria-label={"More actions"}
                    aria-haspopup={"menu"}
                    aria-expanded={moreAnchor !== null}
                    onClick={(event) => setMoreAnchor(event.currentTarget)}
                    sx={{
                      minWidth: 44,
                      minHeight: 44,
                      border: "1px solid",
                      borderColor: "divider",
                    }}
                  >
                    <MoreVertIcon />
                  </IconButton>
                  <Menu
                    open={moreAnchor !== null}
                    anchorEl={moreAnchor}
                    onClose={() => setMoreAnchor(null)}
                  >
                    {onExport && (
                      <>
                        <MenuItem
                          sx={{ minHeight: 44 }}
                          onClick={() => {
                            setMoreAnchor(null);
                            onExport();
                          }}
                        >
                          Export
                        </MenuItem>
                        <Divider />
                      </>
                    )}
                    <MenuItem
                      sx={{ minHeight: 44, color: "error.main" }}
                      disabled={deleting}
                      onClick={() => {
                        setMoreAnchor(null);
                        onDelete();
                      }}
                    >
                      Delete
                    </MenuItem>
                  </Menu>
                </>
              )}
            </Box>
          )}
        </Box>
      </PageHeader>
      {isCreator && (
        <FormFrame
          title={"Edit adventure"}
          open={editOpen}
          onSave={saveDetails}
          onCancel={() => setEditOpen(false)}
        >
          <Stack spacing={2}>
            <TextField
              label={"Name"}
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              fullWidth
              autoFocus
            />
            <TextField
              label={"Description"}
              value={draftDescription}
              onChange={(event) => setDraftDescription(event.target.value)}
              fullWidth
              multiline
              minRows={2}
            />
          </Stack>
        </FormFrame>
      )}
    </>
  );
}
