import {
  DEFAULT_MAP_COLS,
  DEFAULT_MAP_HEX_SIZE,
  DEFAULT_MAP_ROWS,
} from "components/features/worlds/Locations/LocationMap/mapDimensions";
import type { PlaysetLocationView } from "api-calls/playsets/_getRef";
import { PlaysetLocationMapPreview } from "pages/Playsets/PlaysetPage/PlaysetLocationMapPreview";

/**
 * The map preview on a location proposal card (#383): the uploaded
 * image the proposal names, drawn under a hex grid with the
 * location map's default rows, columns and hex size, reusing the
 * playset Locations section's preview (#485). The proposed
 * location has no stored row or map yet, so the preview reads an
 * empty stored-shaped view over the already-resolved image URL:
 * an empty map draws the default grid alone, over the image.
 */
export function PlaysetProposalMapPreview(props: {
  playsetId: string;
  locationName: string;
  imageUrl: string;
}) {
  const { playsetId, locationName, imageUrl } = props;
  const view: PlaysetLocationView = {
    location: {
      id: "proposed-location",
      playset_id: playsetId,
      name: locationName,
      parent_location_id: null,
      image_filenames: [],
      icon: null,
      shared_with_players: false,
      character_bonds: {},
      type: null,
      fields: null,
      map: {},
      map_rows: DEFAULT_MAP_ROWS,
      map_cols: DEFAULT_MAP_COLS,
      map_hex_size: DEFAULT_MAP_HEX_SIZE,
      map_background_image_filename: null,
      map_background_image_fit: null,
      map_stroke_color: null,
      show_map: true,
      picture_ids: [],
      map_background_picture_id: null,
      created_at: "2026-12-23T00:00:00.000Z",
      updated_at: "2026-12-23T00:00:00.000Z",
    },
    gmDetails: undefined,
    publicNote: undefined,
    gmOnlyNote: undefined,
  };
  return (
    <PlaysetLocationMapPreview
      playsetId={playsetId}
      view={view}
      views={[view]}
      backgroundImageUrl={imageUrl}
    />
  );
}
