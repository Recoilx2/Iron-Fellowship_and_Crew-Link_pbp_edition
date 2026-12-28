import { Box } from "@mui/material";
import { LocationHexagon } from "components/features/worlds/Locations/LocationMap/LocationHexagon";
import {
  DEFAULT_MAP_HEX_SIZE,
  MAX_MAP_DIMENSIONS_PX,
  getMapLayout,
} from "components/features/worlds/Locations/LocationMap/mapDimensions";
import {
  MapBackgroundImage,
  MapCellLabel,
} from "components/features/worlds/Locations/LocationMap/mapDrawing";
import { useImageDimensions } from "components/features/worlds/Locations/LocationMap/useImageDimensions";
import type { PlaysetLocationView } from "api-calls/playsets/_getRef";
import { useResolvedPlaysetImageUrl } from "./useResolvedPlaysetImageUrl";
import type { LocationWithGMProperties } from "stores/world/currentWorld/locations/locations.slice.type";
import { getValidLocations } from "components/features/worlds/Locations/LocationMap/checkIsLocationCell";
import { renderHexCells } from "components/features/worlds/Locations/LocationMap/hexGrid";
import { getConnections } from "components/features/worlds/Locations/LocationMap/pathConnections";
import {
  LocationMap as ILocationMap,
  MapBackgroundImageFit,
  MapEntry,
  MapEntryType,
  MapStrokeColors,
} from "types/Locations.type";

/**
 * One preview hex. A hex holding a child location resolves that child's
 * first stored image (#485) so the hexagon draws it, as the world map
 * draws a placed location's image; without a stored image the child's
 * icon is drawn instead.
 */
function PlaysetLocationMapPreviewHex(props: {
  playsetId: string;
  locationId: string;
  x: number;
  y: number;
  hexSize: number;
  locationMap: Record<string, LocationWithGMProperties>;
  imageFilenameByLocationId: Record<string, string | undefined>;
  mapEntry: MapEntry | undefined;
  pathConnections:
    | {
        topLeft?: boolean;
        topRight?: boolean;
        left?: boolean;
        right?: boolean;
        bottomLeft?: boolean;
        bottomRight?: boolean;
      }
    | undefined;
  hasBackgroundImage: boolean;
  mapStrokeColor: MapStrokeColors;
}) {
  const firstLocationId =
    props.mapEntry?.type === MapEntryType.Location
      ? getValidLocations(
          props.locationId,
          props.locationMap,
          props.mapEntry.locationIds
        )[0]
      : undefined;
  const imageUrl = useResolvedPlaysetImageUrl(
    props.playsetId,
    firstLocationId ?? "",
    firstLocationId
      ? props.imageFilenameByLocationId[firstLocationId]
      : undefined
  );
  const locationMap =
    imageUrl && firstLocationId
      ? {
          ...props.locationMap,
          [firstLocationId]: {
            ...props.locationMap[firstLocationId],
            imageUrl,
          },
        }
      : props.locationMap;

  return (
    <LocationHexagon
      locationId={props.locationId}
      x={props.x}
      y={props.y}
      size={props.hexSize}
      locationMap={locationMap}
      mapEntry={props.mapEntry}
      pathConnections={props.pathConnections}
      hasBackgroundImage={props.hasBackgroundImage}
      mapStrokeColor={props.mapStrokeColor}
    />
  );
}

/**
 * A read-only preview of a playset location's hex map on its map
 * background image (#485), drawn with the location map's existing
 * rendering pieces (the map layout and the hexagon) but with no tools,
 * tokens or editing: the creator sees here what the builder or import
 * stored. A location whose map is hidden (`show_map` false) or absent
 * shows nothing.
 */
export function PlaysetLocationMapPreview(props: {
  playsetId: string;
  view: PlaysetLocationView;
  views: PlaysetLocationView[];
  /**
   * A background image URL already resolved by the caller (#383:
   * the builder proposal card previews an uploaded image that is
   * not yet a stored playset image). Stored locations resolve
   * theirs from `map_background_image_filename` as before.
   */
  backgroundImageUrl?: string;
}) {
  const { playsetId, view, views } = props;
  const location = view.location;
  const map = location.map as unknown as ILocationMap | null;
  const resolvedBackgroundUrl = useResolvedPlaysetImageUrl(
    playsetId,
    location.id,
    location.map_background_image_filename
  );
  const backgroundUrl = props.backgroundImageUrl ?? resolvedBackgroundUrl;
  const mapBackgroundFit =
    location.map_background_image_fit === MapBackgroundImageFit.Cover
      ? MapBackgroundImageFit.Cover
      : MapBackgroundImageFit.Contain;
  const backgroundImageDimensions = useImageDimensions(
    backgroundUrl && mapBackgroundFit === MapBackgroundImageFit.Contain
      ? backgroundUrl
      : undefined
  );

  if (!map || location.show_map === false) {
    return null;
  }

  const mapStrokeColor = backgroundUrl
    ? location.map_stroke_color === MapStrokeColors.Light ||
      location.map_stroke_color === MapStrokeColors.Dark
      ? (location.map_stroke_color as MapStrokeColors)
      : MapStrokeColors.Dark
    : MapStrokeColors.Light;
  const hexSize = location.map_hex_size ?? DEFAULT_MAP_HEX_SIZE;
  const { rows, cols, width, height, firstColOffset, firstRowOffset } =
    getMapLayout({
      hexSize,
      maxWidth: MAX_MAP_DIMENSIONS_PX,
      maxHeight: MAX_MAP_DIMENSIONS_PX,
      imageDimensions: backgroundImageDimensions,
      mapRows: location.map_rows ?? undefined,
      mapCols: location.map_cols ?? undefined,
    });
  const gridLayout = { rows, cols, hexSize, firstColOffset, firstRowOffset };

  // The world map's location entries, from the playset rows: a hex
  // holding child locations is only recognised (and only joins a path)
  // when each child's parentLocationId is the viewed location, so the
  // rows' parent, icon and image filenames all carry across.
  const locationMap: Record<string, LocationWithGMProperties> = {};
  const imageFilenameByLocationId: Record<string, string | undefined> = {};
  for (const sibling of views) {
    locationMap[sibling.location.id] = {
      name: sibling.location.name,
      parentLocationId: sibling.location.parent_location_id ?? undefined,
      ...(sibling.location.image_filenames.length > 0
        ? { imageFilenames: sibling.location.image_filenames }
        : {}),
      ...(sibling.location.icon
        ? {
            icon: sibling.location
              .icon as unknown as LocationWithGMProperties["icon"],
          }
        : {}),
      type: sibling.location.type ?? undefined,
      updatedDate: sibling.location.updated_at
        ? new Date(sibling.location.updated_at)
        : new Date(0),
      createdDate: sibling.location.created_at
        ? new Date(sibling.location.created_at)
        : new Date(0),
    };
    imageFilenameByLocationId[sibling.location.id] =
      sibling.location.image_filenames[0];
  }

  return (
    <Box sx={{ mt: 1, overflowX: "auto" }}>
      <svg
        width={width}
        height={height}
        role={"img"}
        aria-label={`Map preview for ${location.name || "this location"}`}
        style={{ minWidth: width, minHeight: height }}
      >
        {backgroundUrl && (
          <MapBackgroundImage
            url={backgroundUrl}
            width={width}
            height={height}
          />
        )}
        {renderHexCells(gridLayout, ({ row, col, x, y }) => {
          const mapEntry = map[row]?.[col] ?? undefined;
          return (
            <PlaysetLocationMapPreviewHex
              playsetId={playsetId}
              locationId={location.id}
              key={`${x}-${y}`}
              x={x}
              y={y}
              hexSize={hexSize}
              locationMap={locationMap}
              imageFilenameByLocationId={imageFilenameByLocationId}
              mapEntry={mapEntry}
              pathConnections={
                mapEntry?.type === MapEntryType.Path
                  ? getConnections(map, row, col, location.id, locationMap)
                  : undefined
              }
              hasBackgroundImage={!!backgroundUrl}
              mapStrokeColor={mapStrokeColor}
            />
          );
        })}
        {renderHexCells(gridLayout, ({ row, col, x, y }) => {
          const cell = map[row]?.[col];
          const locationIds =
            cell?.type === MapEntryType.Location
              ? getValidLocations(location.id, locationMap, cell.locationIds)
              : [];
          const name =
            locationIds.length === 1
              ? locationMap[locationIds[0]]?.name
              : locationIds.length > 1
                ? `${locationIds.length} Locations`
                : undefined;

          if (!name) {
            return null;
          }
          return (
            <MapCellLabel
              key={`${x}-${y}-label`}
              x={x}
              y={y}
              hexSize={hexSize}
              name={name}
              hasBackgroundImage={!!backgroundUrl}
              ariaHidden={true}
            />
          );
        })}
      </svg>
    </Box>
  );
}
