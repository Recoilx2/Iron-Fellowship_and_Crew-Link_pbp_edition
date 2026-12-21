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
import { getConnections } from "components/features/worlds/Locations/LocationMap/pathConnections";
import {
  LocationMap as ILocationMap,
  MapBackgroundImageFit,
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

  const locationMap: Record<string, LocationWithGMProperties> = {};
  for (const sibling of views) {
    locationMap[sibling.location.id] = {
      name: sibling.location.name,
      type: sibling.location.type ?? undefined,
      updatedDate: sibling.location.updated_at
        ? new Date(sibling.location.updated_at)
        : new Date(0),
      createdDate: sibling.location.created_at
        ? new Date(sibling.location.created_at)
        : new Date(0),
    };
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
              <LocationHexagon
                locationId={location.id}
                key={`${x}-${y}`}
                x={x}
                y={y}
                size={hexSize}
                locationMap={locationMap}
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
      </svg>
    </Box>
  );
}
