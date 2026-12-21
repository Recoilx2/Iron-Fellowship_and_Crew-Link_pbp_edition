import {
  Box,
  Button,
  FormControl,
  InputLabel,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemText,
  Menu,
  MenuItem,
  Select,
  Typography,
} from "@mui/material";
import { LocationHexagon, LocationHexagonProps } from "./LocationHexagon";
import {
  LocationMap as ILocationMap,
  MapBackgroundImageFit,
  MapEntryBackgroundColors,
  MapEntryType,
  MapStrokeColors,
} from "types/Locations.type";
import { useStore } from "stores/store";
import { useEffect, useState } from "react";
import { MapTool, MapTools, draggableMapTools } from "./MapTools.enum";
import { MapToolChooser } from "./MapToolChooser";
import { LocationItemAvatar } from "./LocationItemAvatar";
import { checkIsLocationCell, getValidLocations } from "./checkIsLocationCell";
import { LocationWithGMProperties } from "stores/world/currentWorld/locations/locations.slice.type";
import { useIsOnCampaignPage } from "hooks/useIsOnCampaignPage";
import { currentUserIsGm } from "stores/currentUserIsGm";
import { TokenKind } from "api-calls/world/tokens/_token.type";
import { effectivePartyHolderId, groupTokensByCell } from "./tokensByCell";
import { useRulesetProfile } from "hooks/useRulesetProfile";
import { locationConfigs } from "config/locations.config";
import { useRoller } from "stores/appState/useRoller";
import { useImageDimensions } from "./useImageDimensions";
import { MapOverflowOptionsMenu } from "./MapOverflowOptionsMenu";
import {
  DEFAULT_MAP_HEX_SIZE,
  MAX_MAP_DIMENSIONS_PX,
  getColumnCountForRow,
  getMapLayout,
  isCellOutOfBounds,
} from "./mapDimensions";

export interface LocationMapProps {
  locationId: string;
  backgroundImageUrl?: string;
  map?: ILocationMap;
}

const DEFAULT_LABEL_SIZE = (DEFAULT_MAP_HEX_SIZE * 3) / 4;
const LABEL_SCALE_EXPONENT = 0.75;

export function LocationMap(props: LocationMapProps) {
  const { locationId, map = {}, backgroundImageUrl } = props;
  const locationMap = useStore(
    (store) => store.worlds.currentWorld.currentWorldLocations.locationMap
  );
  const currentLocation = locationMap[locationId];

  const mapStrokeColor = backgroundImageUrl
    ? currentLocation?.mapStrokeColor ?? MapStrokeColors.Dark
    : MapStrokeColors.Light;
  const mapBackgroundFit =
    currentLocation?.mapBackgroundImageFit ?? MapBackgroundImageFit.Contain;

  const backgroundImageDimensions = useImageDimensions(
    backgroundImageUrl && mapBackgroundFit === MapBackgroundImageFit.Contain
      ? backgroundImageUrl
      : undefined
  );

  const hexSize = currentLocation?.mapHexSize ?? DEFAULT_MAP_HEX_SIZE;

  const { rows, cols, width, height, firstColOffset, firstRowOffset } =
    getMapLayout({
      hexSize,
      maxWidth: MAX_MAP_DIMENSIONS_PX,
      maxHeight: MAX_MAP_DIMENSIONS_PX,
      imageDimensions: backgroundImageDimensions,
      mapRows: currentLocation?.mapRows,
      mapCols: currentLocation?.mapCols,
    });

  const verticalSpacing: number = 1.5 * hexSize;
  const horizontalSpacing: number = hexSize * Math.sqrt(3);
  const offsetX: number = (hexSize * Math.sqrt(3)) / 2;
  const labelScaleRatio = Math.pow(
    hexSize / DEFAULT_MAP_HEX_SIZE,
    LABEL_SCALE_EXPONENT
  );
  const labelSize = DEFAULT_LABEL_SIZE * labelScaleRatio;
  const labelOutlineWidth = Math.max(1.5, labelSize / 9);

  const settingId = useRulesetProfile().world.locationConfigKey;
  const settingConfig = locationConfigs[settingId];

  const createLocation = useStore(
    (store) =>
      store.worlds.currentWorld.currentWorldLocations.createSpecificLocation
  );
  const updateLocation = useStore(
    (store) => store.worlds.currentWorld.currentWorldLocations.updateLocation
  );
  const placeLocationOnMap = useStore(
    (store) =>
      store.worlds.currentWorld.currentWorldLocations.placeLocationOnMap
  );
  const setOpenLocationId = useStore(
    (store) => store.worlds.currentWorld.currentWorldLocations.setOpenLocationId
  );
  const moveLocation = useStore(
    (store) => store.worlds.currentWorld.currentWorldLocations.moveLocation
  );

  // Tokens show only on the campaign page (matched by route, not the
  // store's current campaign, which a character sheet also sets). Its
  // GMs place any token, the party token included, and assign it to a
  // player; a player places and moves only their own character's token,
  // and moves the party token by its cell only while they hold it. The
  // database enforces the same rules.
  const isOnCampaignPage = useIsOnCampaignPage();
  const isCampaignGm = useStore((store) => currentUserIsGm(store));
  const uid = useStore((store) => store.auth.uid);
  const campaignId = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaignId
  );
  const characterMap = useStore(
    (store) => store.campaigns.currentCampaign.characters.characterMap
  );
  const npcMap = useStore(
    (store) => store.worlds.currentWorld.currentWorldNPCs.npcMap
  );
  const subscribeToTokens = useStore(
    (store) => store.tokens.subscribeToTokens
  );
  const placeCharacterToken = useStore(
    (store) => store.tokens.placeCharacterToken
  );
  const placeNpcToken = useStore((store) => store.tokens.placeNpcToken);
  const placePartyToken = useStore((store) => store.tokens.placePartyToken);
  const removePlacedToken = useStore((store) => store.tokens.removeToken);
  const movePlacedToken = useStore((store) => store.tokens.moveToken);
  const assignPartyHolder = useStore(
    (store) => store.tokens.assignPartyTokenHolder
  );
  const campaignUsers = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign?.users
  );
  const campaignGmIds = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign?.gmIds
  );
  // The GM token movement switch (#387), on by default: while off,
  // players place and move no token (the database refuses too) and
  // see the locked note; GMs move every token either way.
  const playersMoveTokens = useStore(
    (store) =>
      store.campaigns.currentCampaign.currentCampaign?.playersMoveTokens
  );
  const playersCanMoveTokens = playersMoveTokens !== false;
  const tokenMovementLocked =
    isOnCampaignPage && !isCampaignGm && !playersCanMoveTokens;
  const updateCampaign = useStore(
    (store) => store.campaigns.currentCampaign.updateCampaign
  );
  const userMap = useStore((store) => store.users.userMap);
  const tokensOnLocation = useStore((store) =>
    campaignId
      ? store.tokens.tokensByCampaignLocation[campaignId]?.[locationId]
      : undefined
  );

  // Tokens follow the map live while it is open on the campaign page:
  // the listener's first fetch loads them, and placements, moves,
  // removals and sharing changes arrive without a reload.
  useEffect(() => {
    if (isOnCampaignPage && campaignId) {
      return subscribeToTokens(campaignId, locationId);
    }
  }, [isOnCampaignPage, campaignId, locationId, subscribeToTokens, isCampaignGm]);

  // Member names for the party token holder picker and label come
  // from the roster preload the current-campaign slice already runs
  // whenever the campaign is set or updated.
  const partyTokenOnLocation = tokensOnLocation
    ? Object.values(tokensOnLocation).find(
        (token) => token.kind === TokenKind.Party
      )
    : undefined;
  // A holder who is no longer a member counts as unassigned, here as in
  // the database: only a current member's hold is shown or honoured.
  const partyHolderId = partyTokenOnLocation
    ? effectivePartyHolderId(partyTokenOnLocation, campaignUsers)
    : undefined;
  const isPartyHolder = !!uid && partyHolderId === uid;
  // The holder is a player, not a GM (GMs move the token anyway, and
  // the empty option already reads "No player (GM moves it)"), so
  // GMs are not offered — except a GM already holding it from before
  // this filter, who stays listed so the GM can hand it on or back.
  const partyHolderOptions = (campaignUsers ?? []).filter(
    (userId) => userId === partyHolderId || !campaignGmIds?.includes(userId)
  );
  const memberName = (userId: string): string =>
    userMap[userId]?.doc?.displayName ??
    Object.values(characterMap).find((character) => character.uid === userId)
      ?.name ??
    "Player";

  // The token picker offers a GM every character and NPC in the
  // campaign and the party token, and a player only their own
  // characters (never NPCs, the party token or another player's
  // character).
  const ownTokenCharacters = Object.entries(characterMap)
    .filter(([, character]) => character.uid === uid)
    .map(([id, character]) => ({ id, name: character.name }));
  const tokenCharacters = isCampaignGm
    ? Object.entries(characterMap).map(([id, character]) => ({
        id,
        name: character.name,
      }))
    : ownTokenCharacters;
  const tokenNpcs = isCampaignGm
    ? Object.entries(npcMap).map(([id, npc]) => ({ id, name: npc.name }))
    : [];

  const canPlaceTokens =
    isOnCampaignPage &&
    (isCampaignGm ||
      (playersCanMoveTokens &&
        (ownTokenCharacters.length > 0 || isPartyHolder)));

  const tokensByCell =
    isOnCampaignPage && tokensOnLocation
      ? groupTokensByCell(
          Object.values(tokensOnLocation),
          Object.fromEntries([
            ...Object.entries(characterMap).map(([id, character]) => [
              id,
              character.name,
            ]),
            ...Object.entries(npcMap).map(([id, npc]) => [id, npc.name]),
            // The party token's holder is named by user id, only while
            // they are still a campaign member.
            ...(partyHolderId
              ? [[partyHolderId, memberName(partyHolderId)]]
              : []),
          ]),
          rows,
          cols
        )
      : new Map<string, { tokenId: string; name: string }[]>();

  const [mapTool, setMapTool] = useState<MapTool>();

  const [multiLocationChooserState, setMultiLocationChooserState] = useState<{
    open: boolean;
    locationIds: string[];
    parentCell?: SVGPolygonElement;
  }>({
    open: false,
    locationIds: [],
  });

  const { rollOracleTable } = useRoller();

  const [isDragging, setIsDragging] = useState(false);

  const handleHexClick = async (
    row: number,
    col: number,
    locationIds: string[] | undefined,
    cellRef: SVGPolygonElement
  ) => {
    // TODO - check if location still exists when overwriting. If it doesn't, we can overwrite it no problem
    if (mapTool?.type === MapTools.AddPath) {
      const currentCell = map[row]?.[col];
      if (
        !checkIsLocationCell(currentCell ?? undefined, locationId, locationMap)
      ) {
        updateLocation(locationId, {
          [`map.${row}.${col}.type`]:
            currentCell?.type === MapEntryType.Path ? null : MapEntryType.Path,
        }).catch(() => {});
      }
    } else if (mapTool?.type === MapTools.AddLocation) {
      const type = mapTool.locationType;
      const locationConfig = settingConfig?.locationTypeOverrides?.[type];
      const configCreateLocation =
        settingConfig?.locationTypeOverrides?.[type]?.config.createLocation;
      createLocation({
        name: `${locationConfig ? locationConfig.label : "New Location"}`,
        parentLocationId: locationId,
        sharedWithPlayers: true,
        type: type,
        updatedDate: new Date(),
        createdDate: new Date(),
        ...(configCreateLocation
          ? await configCreateLocation(rollOracleTable)
          : {}),
      })
        .then((id) => {
          placeLocationOnMap(locationId, row, col, id).catch(() => {});
        })
        .catch(() => {});
      setMapTool(undefined);
    } else if (mapTool?.type === MapTools.MoveLocation) {
      const locationToMove = locationMap[mapTool.locationId];
      if (locationToMove) {
        moveLocation(
          mapTool.locationId,
          locationToMove,
          locationId,
          row,
          col
        ).catch(() => {});
        setMapTool(undefined);
      }
    } else if (mapTool?.type === MapTools.BackgroundPaint) {
      const color = mapTool.color;
      updateLocation(locationId, {
        [`map.${row}.${col}.background.color`]: color,
      }).catch(() => {});
    } else if (!mapTool && locationIds) {
      const filteredLocationIds = getValidLocations(
        locationId,
        locationMap,
        locationIds
      );
      if (filteredLocationIds.length === 1) {
        setOpenLocationId(filteredLocationIds[0]);
      } else if (filteredLocationIds.length > 1) {
        setMultiLocationChooserState({
          open: true,
          locationIds: filteredLocationIds,
          parentCell: cellRef,
        });
      }
    } else if (mapTool?.type === MapTools.PlaceToken) {
      // Clicking the cell the chosen token stands on removes it (GMs
      // only: a player never removes a token, not even their own);
      // clicking another cell places it, or moves it there when its
      // token already stands on a different cell. A cell outside the
      // map is refused: the tool stays armed so a cell on the map can
      // still be chosen. A player may work only through a tool armed
      // for their own character, or for the party token while they
      // hold it on this location (moving it by cell only, below);
      // never an NPC, another player's character or a party token
      // they do not hold. The database enforces the same rule if a
      // tool for one is ever armed.
      const tokenToolIsAllowed =
        isCampaignGm ||
        (playersCanMoveTokens &&
          ((mapTool.characterId !== undefined &&
            characterMap[mapTool.characterId]?.uid === uid) ||
            (mapTool.party === true && isPartyHolder)));
      if (!tokenToolIsAllowed) {
        return;
      }
      if (campaignId && tokensOnLocation) {
        const existing = Object.values(tokensOnLocation).find(
          (token) =>
            (mapTool.characterId !== undefined &&
              token.kind === TokenKind.Character &&
              token.characterId === mapTool.characterId) ||
            (mapTool.npcId !== undefined &&
              token.kind === TokenKind.Npc &&
              token.npcId === mapTool.npcId) ||
            (mapTool.party === true && token.kind === TokenKind.Party)
        );
        if (existing && existing.row === row && existing.col === col) {
          // A GM clicking the cell removes the token. A player does
          // not remove tokens, so their own token stays standing and
          // the tool stays armed for another cell.
          if (isCampaignGm) {
            removePlacedToken(campaignId, locationId, existing.id).catch(
              () => {}
            );
            setMapTool(undefined);
          }
        } else if (existing) {
          if (!isCellOutOfBounds(row, col, rows, cols)) {
            movePlacedToken(
              campaignId,
              locationId,
              existing.id,
              row,
              col
            )
              .then(() => setMapTool(undefined))
              .catch(() => {});
          }
        } else if (!isCellOutOfBounds(row, col, rows, cols)) {
          // No matching token stands on this location. For the party
          // token that may mean it stands on another location of the
          // campaign: placing puts it on this cell wherever it stood
          // (the slice moves it there), still GMs only.
          const placed =
            mapTool.party === true
              ? placePartyToken(campaignId, locationId, row, col)
              : mapTool.npcId !== undefined
                ? placeNpcToken(
                    campaignId,
                    locationId,
                    mapTool.npcId,
                    row,
                    col
                  )
                : mapTool.characterId !== undefined
                  ? placeCharacterToken(
                      campaignId,
                      locationId,
                      mapTool.characterId,
                      row,
                      col
                    )
                  : undefined;
          placed
            ?.then(() => setMapTool(undefined))
            .catch(() => {});
        }
      }
    } else if (mapTool?.type === MapTools.BackgroundEraser) {
      updateLocation(locationId, {
        [`map.${row}.${col}.background`]: null,
      }).catch(() => {});
    }
  };

  const getHexLocationIds = (row: number, col: number): string[] => {
    const hex = map[row]?.[col];
    return hex?.type === MapEntryType.Location
      ? getValidLocations(locationId, locationMap, hex.locationIds)
      : [];
  };

  // The name shown on a hex holding these locations, if it holds any.
  const getHexLocationName = (locationIds: string[]): string | undefined => {
    if (locationIds.length === 1) {
      return locationMap[locationIds[0]]?.name;
    } else if (locationIds.length > 1) {
      return `${locationIds.length} Locations`;
    }
    return undefined;
  };

  const handleFillBackground = () => {
    if (mapTool?.type === MapTools.BackgroundPaint) {
      const color = mapTool.color;
      const updates: Record<string, MapEntryBackgroundColors> = {};
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < getColumnCountForRow(cols, row); col++) {
          updates[`map.${row}.${col}.background.color`] = color;
        }
      }
      updateLocation(locationId, updates).catch(() => {});
      setMapTool(undefined);
    } else if (mapTool?.type === MapTools.BackgroundEraser) {
      const updates: Record<string, null> = {};
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < getColumnCountForRow(cols, row); col++) {
          updates[`map.${row}.${col}.background`] = null;
        }
      }
      updateLocation(locationId, updates).catch(() => {});
      setMapTool(undefined);
    }
  };

  return (
    <Box
      width={"100%"}
      overflow={"hidden"}
      sx={{
        bgcolor: "background.mapBackground",
        color: "#fff",
        overflowX: "auto",
      }}
    >
      <Box
        sx={(theme) => ({
          p: { xs: 2, sm: 3 },
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          minWidth: width,
          color: "#fff",
          "&>svg": {
            display: "flex",
            marginX: "auto",
          },

          "& .hexagon": {
            cursor: "pointer",
            fill: theme.palette.grey[900],
            fillOpacity: "0%",
            color: theme.palette.grey[600],
            "&:hover, &:focus-visible": {
              fill: theme.palette.grey[200],
              fillOpacity: "20%",
            },
          },
          "& .path-line": {
            background: "none",
            pointerEvents: "none",
            height: 0,
            overflow: "visible",
          },
        })}
      >
        <Box
          mb={1}
          color={"grey.300"}
          mx={"auto"}
          minWidth={width}
          display={"flex"}
          alignItems={"flex-start"}
          justifyContent={"space-between"}
        >
          <Box>
            {(mapTool?.type === MapTools.BackgroundPaint ||
              mapTool?.type === MapTools.BackgroundEraser) && (
              <Button
                color={"inherit"}
                size={"small"}
                variant={"outlined"}
                sx={{ ml: 1 }}
                onClick={() => handleFillBackground()}
              >
                {mapTool?.type === MapTools.BackgroundPaint
                  ? "Fill Background"
                  : "Clear Background"}
              </Button>
            )}
          </Box>
          {/* A holder can move the token only on a location shared
              with players (the database requires it), so the GM
              assigns it where the holder can actually move it. */}
          {isOnCampaignPage &&
            isCampaignGm &&
            campaignId &&
            currentLocation?.sharedWithPlayers &&
            partyTokenOnLocation && (
              <FormControl
                size={"small"}
                sx={{
                  minWidth: 220,
                  "& .MuiInputLabel-root, & .MuiSelect-icon": {
                    color: "#fff",
                  },
                  "& .MuiOutlinedInput-notchedOutline": {
                    borderColor: "#fff",
                  },
                }}
              >
                <InputLabel id={"party-token-holder-label"}>
                  Party token holder
                </InputLabel>
                <Select
                  labelId={"party-token-holder-label"}
                  label={"Party token holder"}
                  value={partyHolderId ?? ""}
                  onChange={(event) => {
                    assignPartyHolder(
                      campaignId,
                      partyTokenOnLocation.id,
                      event.target.value || undefined
                    ).catch(() => {});
                  }}
                  sx={{ color: "#fff" }}
                >
                  <MenuItem value={""}>No player (GM moves it)</MenuItem>
                  {partyHolderOptions.map((userId) => (
                    <MenuItem key={userId} value={userId}>
                      {memberName(userId)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
          <MapOverflowOptionsMenu
            locationId={locationId}
            hasBackgroundImage={!!backgroundImageUrl}
            mapStrokeColor={mapStrokeColor}
            mapBackgroundImageFit={mapBackgroundFit}
          />
        </Box>

        <svg
          width={width}
          height={height}
          style={{ minWidth: width, minHeight: height, overflow: "visible" }}
        >
          {backgroundImageUrl && (
            <image
              width={width}
              height={height}
              href={backgroundImageUrl}
              preserveAspectRatio={
                mapBackgroundFit === MapBackgroundImageFit.Contain
                  ? "xMidYMid slice"
                  : "xMidYMid slice"
              }
              style={{
                background: "none",
                pointerEvents: "none",
              }}
              x={0}
              y={0}
            ></image>
          )}
          {new Array(rows).fill(0).map((_, row) => {
            return new Array(getColumnCountForRow(cols, row))
              .fill(0)
              .map((_, col) => {
                const x: number =
                  col * horizontalSpacing +
                  (row % 2 === 1 ? offsetX : 0) +
                  hexSize +
                  firstColOffset;
                const y: number =
                  row * verticalSpacing + hexSize + firstRowOffset;

                const mapEntry = map[row]?.[col];

                let pathConnections: LocationHexagonProps["pathConnections"] =
                  undefined;

                if (mapEntry?.type === MapEntryType.Path) {
                  pathConnections = getConnections(
                    map,
                    row,
                    col,
                    locationId,
                    locationMap
                  );
                }

                const locationIds =
                  mapEntry?.type === MapEntryType.Location
                    ? mapEntry.locationIds
                    : [];

                // With no tool chosen, a hex holding locations opens them, so
                // it is a button for keyboards and screen readers. Painting
                // with the tools stays pointer only; the Sub-Locations tab
                // lists the same locations.
                const hexLocationIds = !mapTool
                  ? getHexLocationIds(row, col)
                  : [];

                return (
                  <LocationHexagon
                    locationId={locationId}
                    key={`${x}-${y}`}
                    x={x}
                    y={y}
                    size={hexSize}
                    locationMap={locationMap}
                    mapEntry={mapEntry ?? undefined}
                    tokens={tokensByCell.get(`${row}-${col}`)}
                    pathConnections={pathConnections}
                    buttonLabel={getHexLocationName(hexLocationIds)}
                    opensMenu={hexLocationIds.length > 1}
                    onClick={(cell) => {
                      if (
                        !mapTool ||
                        (mapTool && !draggableMapTools.includes(mapTool.type))
                      ) {
                        handleHexClick(row, col, locationIds, cell);
                      }
                    }}
                    hasBackgroundImage={!!backgroundImageUrl}
                    mapStrokeColor={mapStrokeColor}
                    onMouseDown={(cell) => {
                      if (mapTool && draggableMapTools.includes(mapTool.type)) {
                        handleHexClick(row, col, locationIds, cell);
                      }
                      setIsDragging(true);
                    }}
                    onMouseUp={() => setIsDragging(false)}
                    onMouseEnter={(cell) => {
                      if (
                        isDragging &&
                        mapTool &&
                        draggableMapTools.includes(mapTool.type)
                      ) {
                        handleHexClick(row, col, locationIds, cell);
                      }
                    }}
                  />
                );
              });
          })}
          {new Array(rows).fill(0).map((r, row) => {
            return new Array(getColumnCountForRow(cols, row))
              .fill(0)
              .map((c, col) => {
                const x: number =
                  col * horizontalSpacing +
                  (row % 2 === 1 ? offsetX : 0) +
                  hexSize +
                  firstColOffset;
                const y: number =
                  row * verticalSpacing + hexSize + firstRowOffset;

                const name = getHexLocationName(getHexLocationIds(row, col));

                if (name) {
                  return (
                    // The hex button already reads the name out.
                    <g key={`${x}-${y}-group`} aria-hidden={!mapTool}>
                      <text
                        key={`${x}-${y}`}
                        x={x}
                        y={y - labelSize}
                        fontSize={labelSize}
                        textAnchor="middle"
                        fill={"#fff"}
                        style={{
                          background: "none",
                          pointerEvents: "none",

                          paintOrder: "stroke",
                          stroke: "#000000",
                          strokeOpacity: backgroundImageUrl ? "100%" : "60%",
                          strokeWidth: labelOutlineWidth,
                          strokeLinecap: "butt",
                          strokeLinejoin: "miter",
                        }}
                        strokeWidth={labelOutlineWidth}
                        color={"#000"}
                      >
                        {name}
                      </text>
                    </g>
                  );
                } else {
                  return null;
                }
              });
          })}
        </svg>
        <Menu
          open={multiLocationChooserState.open}
          anchorEl={multiLocationChooserState.parentCell}
          anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
          transformOrigin={{ vertical: "top", horizontal: "center" }}
          onClose={() =>
            setMultiLocationChooserState((prev) => ({ ...prev, open: false }))
          }
        >
          {multiLocationChooserState.locationIds.map((locationId) => {
            const location = locationMap[locationId];
            if (!location) return null;
            return (
              <ListItem
                key={locationId}
                onClick={() => {
                  setOpenLocationId(locationId);
                  setMultiLocationChooserState({
                    open: false,
                    locationIds: [],
                  });
                }}
                disablePadding
              >
                <ListItemButton onClick={() => setOpenLocationId(locationId)}>
                  <ListItemAvatar>
                    <LocationItemAvatar location={location} />
                  </ListItemAvatar>
                  <ListItemText>{location.name}</ListItemText>
                </ListItemButton>
              </ListItem>
            );
          })}
        </Menu>
        {tokenMovementLocked && (
          <Box display={"flex"} justifyContent={"center"} mt={2}>
            <Typography color={"grey.300"}>
              Token movement locked by the GM
            </Typography>
          </Box>
        )}
        <MapToolChooser
          currentTool={mapTool}
          setCurrentTool={setMapTool}
          locations={locationMap}
          currentLocationId={locationId}
          canPlaceTokens={canPlaceTokens}
          tokenCharacters={tokenCharacters}
          tokenNpcs={tokenNpcs}
          canPlacePartyToken={
            isCampaignGm || (playersCanMoveTokens && isPartyHolder)
          }
          playersCanMoveTokens={playersCanMoveTokens}
          onPlayersCanMoveTokensChange={
            isOnCampaignPage && isCampaignGm && campaignId
              ? (enabled) =>
                  updateCampaign({ playersMoveTokens: enabled }).catch(
                    () => {}
                  )
              : undefined
          }
        />
      </Box>
    </Box>
  );
}

export const getConnections = (
  mapItems: ILocationMap,
  row: number,
  col: number,
  locationId: string,
  locations: Record<string, LocationWithGMProperties>
) => {
  const isEvenRow = row % 2 === 0;

  // Default connections
  const connections: LocationHexagonProps["pathConnections"] = {
    topLeft: false,
    topRight: false,
    left: false,
    right: false,
    bottomLeft: false,
    bottomRight: false,
  };

  // Check if there is a hexagon in the given direction
  const hasHexagon = (r: number, c: number): boolean => {
    const entry = mapItems[r]?.[c];
    if (!entry) return false;

    if (entry.type === MapEntryType.Path) return true;
    else if (entry.type === MapEntryType.Location)
      return checkIsLocationCell(entry, locationId, locations);
    return !!mapItems[r]?.[c]?.type;
  };

  if (isEvenRow) {
    connections.topLeft = hasHexagon(row - 1, col - 1);
    connections.topRight = hasHexagon(row - 1, col);
    connections.left = hasHexagon(row, col - 1);
    connections.right = hasHexagon(row, col + 1);
    connections.bottomLeft = hasHexagon(row + 1, col - 1);
    connections.bottomRight = hasHexagon(row + 1, col);
  } else {
    connections.topLeft = hasHexagon(row - 1, col);
    connections.topRight = hasHexagon(row - 1, col + 1);
    connections.left = hasHexagon(row, col - 1);
    connections.right = hasHexagon(row, col + 1);
    connections.bottomLeft = hasHexagon(row + 1, col);
    connections.bottomRight = hasHexagon(row + 1, col + 1);
  }

  return connections;
};
