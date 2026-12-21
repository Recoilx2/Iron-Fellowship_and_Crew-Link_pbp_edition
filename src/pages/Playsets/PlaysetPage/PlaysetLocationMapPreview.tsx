import { Box, Stack } from "@mui/material";
import { useEffect, useState } from "react";
import { LocationHexagon } from "components/features/worlds/Locations/LocationMap/LocationHexagon";
import {
  DEFAULT_MAP_HEX_SIZE,
  MAX_MAP_DIMENSIONS_PX,
  getColumnCountForRow,
  getMapLayout,
} from "components/features/worlds/Locations/LocationMap/mapDimensions";
import { useImageDimensions } from "components/features/worlds/Locations/LocationMap/useImageDimensions";
import type { PlaysetLocationView } from "api-calls/playsets/_getRef";
import { getPlaysetImageUrl } from "api-calls/playsets/playsetImages";
import { logError } from "functions/errorReference";
import type { LocationWithGMProperties } from "stores/world/currentWorld/locations/locations.slice.type";
import { getValidLocations } from "components/features/worlds/Locations/LocationMap/checkIsLocationCell";
import { getConnections } from "components/features/worlds/Locations/LocationMap/pathConnections";
import {
  LocationMap as ILocationMap,
  MapBackgroundImageFit,
  MapEntry,
  MapEntryType,
  MapStrokeColors,
} from "types/Locations.type";

/**
 * Resolves one stored playset image to an object URL (#485), revoking it
 * when the filename changes or the component goes away. A file that
 * cannot be read (missing, or no longer permitted) simply stays absent.
 */
function useResolvedPlaysetImageUrl(
  playsetId: string,
  itemId: string,
  filename: string | null | undefined
): string | undefined {
  const [resolved, setResolved] = useState<
    { key: string; url: string } | undefined
  >(undefined);
  const key = filename ? `${playsetId}/${itemId}/${filename}` : undefined;

  useEffect(() => {
    if (!filename || !key) {
      return;
    }
    let cancelled = false;
    let objectUrl: string | undefined;
    getPlaysetImageUrl(playsetId, itemId, filename)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setResolved({ key, url });
      })
      .catch((e) => {
        logError("PlaysetLocationImages", e);
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [playsetId, itemId, filename, key]);

  return key && resolved?.key === key ? resolved.url : undefined;
}

function PlaysetLocationImage(props: {
  playsetId: string;
  locationId: string;
  filename: string;
  name: string;
}) {
  const url = useResolvedPlaysetImageUrl(
    props.playsetId,
    props.locationId,
    props.filename
  );
  if (!url) {
    return null;
  }
  return (
    <Box
      component={"img"}
      src={url}
      alt={`${props.name} image ${props.filename}`}
      sx={{ maxWidth: 320, maxHeight: 240, objectFit: "contain" }}
    />
  );
}

/**
 * A playset location's stored images (#485) in the creator's Locations
 * section: each filename on the location row resolves through the
 * playset images API and shows beside the location.
 */
export function PlaysetLocationImages(props: {
  playsetId: string;
  locationId: string;
  filenames: string[];
  name: string;
}) {
  if (props.filenames.length === 0) {
    return null;
  }
  return (
    <Stack direction={"row"} spacing={1} flexWrap={"wrap"} sx={{ mt: 1 }}>
      {props.filenames.map((filename) => (
        <PlaysetLocationImage
          key={filename}
          playsetId={props.playsetId}
          locationId={props.locationId}
          filename={filename}
          name={props.name}
        />
      ))}
    </Stack>
  );
}

const DEFAULT_LABEL_SIZE = (DEFAULT_MAP_HEX_SIZE * 3) / 4;
const LABEL_SCALE_EXPONENT = 0.75;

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
}) {
  const { playsetId, view, views } = props;
  const location = view.location;
  const map = location.map as unknown as ILocationMap | null;
  const backgroundUrl = useResolvedPlaysetImageUrl(
    playsetId,
    location.id,
    location.map_background_image_filename
  );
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
  const verticalSpacing = 1.5 * hexSize;
  const horizontalSpacing = hexSize * Math.sqrt(3);
  const offsetX = (hexSize * Math.sqrt(3)) / 2;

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
            icon: sibling.location.icon as unknown as LocationWithGMProperties["icon"],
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

  const labelScaleRatio = Math.pow(
    hexSize / DEFAULT_MAP_HEX_SIZE,
    LABEL_SCALE_EXPONENT
  );
  const labelSize = DEFAULT_LABEL_SIZE * labelScaleRatio;
  const labelOutlineWidth = Math.max(1.5, labelSize / 9);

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
          <image
            width={width}
            height={height}
            href={backgroundUrl}
            preserveAspectRatio={"xMidYMid slice"}
            style={{ background: "none", pointerEvents: "none" }}
            x={0}
            y={0}
          />
        )}
        {new Array(rows).fill(0).map((_, row) =>
          new Array(getColumnCountForRow(cols, row)).fill(0).map((_, col) => {
            const x =
              col * horizontalSpacing +
              (row % 2 === 1 ? offsetX : 0) +
              hexSize +
              firstColOffset;
            const y = row * verticalSpacing + hexSize + firstRowOffset;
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
          })
        )}
        {new Array(rows).fill(0).map((_, row) =>
          new Array(getColumnCountForRow(cols, row)).fill(0).map((_, col) => {
            const x =
              col * horizontalSpacing +
              (row % 2 === 1 ? offsetX : 0) +
              hexSize +
              firstColOffset;
            const y = row * verticalSpacing + hexSize + firstRowOffset;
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
              <g key={`${x}-${y}-label`} aria-hidden={true}>
                <text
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
                    strokeOpacity: backgroundUrl ? "100%" : "60%",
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
          })
        )}
      </svg>
    </Box>
  );
}
