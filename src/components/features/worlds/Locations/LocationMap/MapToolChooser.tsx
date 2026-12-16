import {
  Box,
  Card,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  FormControlLabel,
  Menu,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { MapTool, MapTools } from "./MapTools.enum";
import PathIcon from "@mui/icons-material/Timeline";
import HelpIcon from "@mui/icons-material/Help";
import { useRulesetProfile } from "hooks/useRulesetProfile";
import { ILocationConfig, locationConfigs } from "config/locations.config";
import { IconColors } from "types/Icon.type";
import { GameIcon } from "components/shared/GameIcons/GameIcon";
import MoveIcon from "@mui/icons-material/OpenWith";
import { useId, useRef, useState } from "react";
import { LocationWithGMProperties } from "stores/world/currentWorld/locations/locations.slice.type";
import { AddMoveLocationChooserDialog } from "./AddMoveLocationChooserDialog";
import DefaultPaintIcon from "@mui/icons-material/Brush";
import { BackgroundColorSelectorList } from "./BackgroundColorSelectorList";
import EraseIcon from "@mui/icons-material/FormatColorReset";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { backgroundColors } from "./backgroundColors";
import CursorIcon from "@mui/icons-material/TouchApp";
import PersonIcon from "@mui/icons-material/Person";
import {
  PlaceTokenChooserDialog,
  TokenCharacterOption,
  TokenNpcOption,
} from "./PlaceTokenChooserDialog";

export interface MapToolChooserProps {
  currentTool?: MapTool;
  setCurrentTool: (tool?: MapTool) => void;
  locations: Record<string, LocationWithGMProperties>;
  currentLocationId: string;
  /** Tokens are placed from the campaign page: by its GMs for anyone, or by a player for their own character only (the caller filters the options). */
  canPlaceTokens?: boolean;
  tokenCharacters?: TokenCharacterOption[];
  tokenNpcs?: TokenNpcOption[];
  /** The picker offers the party token too (campaign GMs, and the player who holds it). */
  canPlacePartyToken?: boolean;
  /** The GM token movement switch (#387): shown only when the caller allows changing it. */
  playersCanMoveTokens?: boolean;
  onPlayersCanMoveTokensChange?: (enabled: boolean) => void;
}

export function MapToolChooser(props: MapToolChooserProps) {
  const {
    currentTool,
    setCurrentTool,
    locations,
    currentLocationId,
    canPlaceTokens,
    tokenCharacters = [],
    tokenNpcs = [],
    canPlacePartyToken,
    playersCanMoveTokens,
    onPlayersCanMoveTokensChange,
  } = props;

  const [addMoveLocationChooserOpen, setAddMoveLocationChooserOpen] =
    useState(false);
  const [placeTokenChooserOpen, setPlaceTokenChooserOpen] = useState(false);

  const [backgroundColorChooserOpen, setBackgroundColorChooserOpen] =
    useState(false);
  const backgroundColorButtonRef = useRef<HTMLButtonElement>(null);
  const backgroundColorMenuId = useId();

  const getToolValue = () => {
    if (currentTool?.type === MapTools.AddPath) {
      return "_path";
    } else if (currentTool?.type === MapTools.AddLocation) {
      return currentTool.locationType ?? "_default";
    } else if (currentTool?.type === MapTools.MoveLocation) {
      return "_addOrMoveLocation";
    } else if (
      currentTool?.type === MapTools.BackgroundPaint ||
      currentTool?.type === MapTools.BackgroundEraser
    ) {
      return "_paintBG";
    } else if (currentTool?.type === MapTools.PlaceToken) {
      return "_placeToken";
    }
    return "_cursor";
  };
  const handleToolSelection = (toolName: string | null) => {
    if (toolName === "_path") {
      setCurrentTool({
        type: MapTools.AddPath,
      });
    } else if (toolName === "_default") {
      setCurrentTool({
        type: MapTools.AddLocation,
        locationType: "",
      });
    } else if (toolName === "_addOrMoveLocation") {
      setCurrentTool(undefined);
      setAddMoveLocationChooserOpen(true);
    } else if (toolName === "_paintBG") {
      setCurrentTool(undefined);
      setBackgroundColorChooserOpen(true);
    } else if (toolName === "_placeToken") {
      setCurrentTool(undefined);
      setPlaceTokenChooserOpen(true);
    } else if (toolName) {
      setCurrentTool({
        type: MapTools.AddLocation,
        locationType: toolName,
      });
    } else if (
      currentTool?.type === MapTools.BackgroundEraser ||
      (currentTool?.type === MapTools.BackgroundPaint && toolName === null)
    ) {
      setCurrentTool(undefined);
      setBackgroundColorChooserOpen(true);
    } else {
      setCurrentTool(undefined);
    }
  };

  const settingId = useRulesetProfile().world.locationConfigKey;
  const settingConfig: ILocationConfig = {
    defaultIcon: {
      key: "GiCompass",
      color: IconColors.White,
    },
    ...locationConfigs[settingId],
  };
  const locationTypeOverrides = settingConfig.locationTypeOverrides ?? {};

  return (
    <>
      <Box
        display={"flex"}
        justifyContent={"center"}
        alignItems={"center"}
        mt={2}
      >
        <ToggleButtonGroup
          value={getToolValue()}
          onChange={(evt, value) => handleToolSelection(value)}
          exclusive
          color={"primary"}
          sx={(theme) => ({
            ["& button"]: {
              borderColor: theme.palette.grey[500],
              "&:hover": {
                bgcolor:
                  theme.palette.grey[theme.palette.mode === "dark" ? 800 : 700],
              },
            },
          })}
        >
          <Tooltip title={"Normal Cursor"}>
            <ToggleButton
              value={"_cursor"}
              sx={(theme) => ({
                bgcolor:
                  currentTool?.type === undefined
                    ? theme.palette.grey[
                        theme.palette.mode === "dark" ? 700 : 600
                      ]
                    : undefined,
              })}
            >
              <CursorIcon sx={{ color: "#fff" }} />
            </ToggleButton>
          </Tooltip>
          <Tooltip title={"Add Path"}>
            <ToggleButton
              value={"_path"}
              sx={(theme) => ({
                bgcolor:
                  currentTool?.type === MapTools.AddPath
                    ? theme.palette.grey[
                        theme.palette.mode === "dark" ? 700 : 600
                      ]
                    : undefined,
              })}
            >
              <PathIcon sx={{ color: "#cbd5e1" }} />
            </ToggleButton>
          </Tooltip>
          <Tooltip title={"Paint Background"}>
            <ToggleButton
              ref={backgroundColorButtonRef}
              value={"_paintBG"}
              aria-haspopup={"menu"}
              aria-expanded={backgroundColorChooserOpen}
              aria-controls={
                backgroundColorChooserOpen ? backgroundColorMenuId : undefined
              }
              sx={(theme) => ({
                bgcolor:
                  currentTool?.type === MapTools.BackgroundPaint ||
                  currentTool?.type === MapTools.BackgroundEraser
                    ? theme.palette.grey[
                        theme.palette.mode === "dark" ? 700 : 600
                      ]
                    : undefined,
              })}
            >
              <PaintIcon currentTool={currentTool} />
              <ExpandMoreIcon fontSize={"small"} sx={{ color: "#fff" }} />
            </ToggleButton>
          </Tooltip>
          {Object.keys(locationTypeOverrides)
            .filter((key) => !locationTypeOverrides[key].hideInTools)
            .map((key) => (
              <Tooltip title={locationTypeOverrides[key].label} key={key}>
                <ToggleButton
                  value={key}
                  sx={(theme) => ({
                    bgcolor:
                      currentTool?.type === MapTools.AddLocation &&
                      currentTool.locationType === key
                        ? theme.palette.grey[
                            theme.palette.mode === "dark" ? 700 : 600
                          ]
                        : undefined,
                  })}
                >
                  <GameIcon
                    iconColor={
                      locationTypeOverrides[key].config.defaultIcon.color
                    }
                    iconName={locationTypeOverrides[key].config.defaultIcon.key}
                  />
                </ToggleButton>
              </Tooltip>
            ))}
          <Tooltip title={"Default Location"}>
            <ToggleButton
              value={"_default"}
              sx={(theme) => ({
                bgcolor:
                  currentTool?.type === MapTools.AddLocation &&
                  currentTool.locationType === ""
                    ? theme.palette.grey[
                        theme.palette.mode === "dark" ? 700 : 600
                      ]
                    : undefined,
              })}
            >
              <GameIcon
                iconColor={settingConfig.defaultIcon.color}
                iconName={settingConfig.defaultIcon.key}
              />
            </ToggleButton>
          </Tooltip>
          <Tooltip title={"Add or Move Existing Location"}>
            <ToggleButton
              value={"_addOrMoveLocation"}
              sx={(theme) => ({
                bgcolor:
                  currentTool?.type === MapTools.MoveLocation
                    ? theme.palette.grey[
                        theme.palette.mode === "dark" ? 700 : 600
                      ]
                    : undefined,
              })}
            >
              <MoveIcon sx={{ color: "#fff" }} />
            </ToggleButton>
          </Tooltip>
          {canPlaceTokens && (
            <Tooltip title={"Place Token"}>
              <ToggleButton
                value={"_placeToken"}
                aria-label={"Place Token"}
                sx={(theme) => ({
                  bgcolor:
                    currentTool?.type === MapTools.PlaceToken
                      ? theme.palette.grey[
                          theme.palette.mode === "dark" ? 700 : 600
                        ]
                      : undefined,
                })}
              >
                <PersonIcon sx={{ color: "#fff" }} />
              </ToggleButton>
            </Tooltip>
          )}
        </ToggleButtonGroup>
        {onPlayersCanMoveTokensChange && (
          <FormControlLabel
            control={
              <Switch
                checked={playersCanMoveTokens !== false}
                onChange={(event) =>
                  onPlayersCanMoveTokensChange(event.target.checked)
                }
              />
            }
            label={"Players can move tokens"}
            sx={{ ml: 2, "& .MuiFormControlLabel-label": { color: "#fff" } }}
          />
        )}
        <Tooltip
          enterTouchDelay={0}
          title={
            <Box p={1} maxWidth={300}>
              <Typography variant={"body2"}>
                Click an icon on the left to select it, then click a hex on the
                map to place it.
              </Typography>
            </Box>
          }
          slots={{ tooltip: Card }}
          slotProps={{
            tooltip: {
              sx: (theme) => ({
                bgcolor: "#fff",
                color: theme.palette.grey[700],
              }),
            },
          }}
        >
          <HelpIcon color={"info"} sx={{ ml: 2 }} />
        </Tooltip>
      </Box>
      <PlaceTokenChooserDialog
        open={placeTokenChooserOpen}
        onClose={() => setPlaceTokenChooserOpen(false)}
        characters={tokenCharacters}
        onCharacterSelected={(characterId) => {
          setCurrentTool({
            type: MapTools.PlaceToken,
            characterId,
          });
          setPlaceTokenChooserOpen(false);
        }}
        npcs={tokenNpcs}
        onNpcSelected={(npcId) => {
          setCurrentTool({
            type: MapTools.PlaceToken,
            npcId,
          });
          setPlaceTokenChooserOpen(false);
        }}
        onPartySelected={
          canPlacePartyToken
            ? () => {
                setCurrentTool({
                  type: MapTools.PlaceToken,
                  party: true,
                });
                setPlaceTokenChooserOpen(false);
              }
            : undefined
        }
      />
      <AddMoveLocationChooserDialog
        open={addMoveLocationChooserOpen}
        onClose={() => setAddMoveLocationChooserOpen(false)}
        locations={locations}
        currentLocationId={currentLocationId}
        onLocationSelected={(locationId) => {
          setCurrentTool({
            type: MapTools.MoveLocation,
            locationId,
          });
          setAddMoveLocationChooserOpen(false);
        }}
      />
      <Menu
        id={backgroundColorMenuId}
        anchorEl={backgroundColorButtonRef.current}
        open={backgroundColorChooserOpen}
        onClose={() => setBackgroundColorChooserOpen(false)}
      >
        <BackgroundColorSelectorList
          onSelect={(color) => {
            setCurrentTool({
              type: MapTools.BackgroundPaint,
              color,
            });
            setBackgroundColorChooserOpen(false);
          }}
        />
        <ListItem disablePadding>
          <ListItemButton
            onClick={() => {
              setCurrentTool({ type: MapTools.BackgroundEraser });
              setBackgroundColorChooserOpen(false);
            }}
          >
            <ListItemIcon
              sx={{
                minWidth: 24,
                mr: 2,
              }}
            >
              <EraseIcon />
            </ListItemIcon>
            <ListItemText primary={"Erase"} />
          </ListItemButton>
        </ListItem>
      </Menu>
    </>
  );
}

function PaintIcon(props: { currentTool?: MapTool }) {
  const { currentTool } = props;

  if (currentTool?.type === MapTools.BackgroundEraser) {
    return <EraseIcon sx={{ color: "#fff" }} />;
  }
  if (currentTool?.type === MapTools.BackgroundPaint) {
    return (
      <Box
        sx={{
          bgcolor: backgroundColors[currentTool.color].color,
          width: 20,
          height: 20,
          borderRadius: 999,
          border: "1px solid #00000070",
        }}
      />
    );
  }
  return <DefaultPaintIcon sx={{ color: "#fff" }} />;
}
