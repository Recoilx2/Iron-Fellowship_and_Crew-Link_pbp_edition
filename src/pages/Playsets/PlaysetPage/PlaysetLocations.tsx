import { listPlaysetLocations } from "api-calls/playsets/listPlaysetLocations";
import { deletePlaysetLocation } from "api-calls/playsets/deletePlaysetLocation";
import type {
  PlaysetLocationGMDetailsTableRow,
  PlaysetLocationView,
} from "api-calls/playsets/_getRef";
import {
  PLAYSET_LOCATION_GM_LABELS,
  gmDetailLines,
} from "../PlaysetBuilderPage/playsetProposalFieldLabels";
import { PlaysetLocationMapPreview } from "./PlaysetLocationMapPreview";
import {
  PlaysetItemGMDetails,
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";

function locationGMDetailLines(
  gmDetails: PlaysetLocationGMDetailsTableRow | undefined
): string[] {
  if (!gmDetails) {
    return [];
  }
  const fieldLines = gmDetails.fields
    ? Object.entries(gmDetails.fields)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}: ${value}`)
    : [];
  return [
    ...fieldLines,
    ...gmDetailLines(PLAYSET_LOCATION_GM_LABELS, gmDetails),
  ];
}

/**
 * The playset page's Locations section (#363): every location of the
 * playset with its name, shared flag, GM details and its public and
 * GM-only notes as Markdown, shown to the playset's creator only (the
 * content area only renders this for them). The creator deletes a
 * location here; its GM details, notes and stored images go with it.
 * Content arrives through the builder or import (later tickets) --
 * there is no editing by hand. Each location's images and a read-only
 * preview of its hex map on its map background image show here (#485).
 */
export function PlaysetLocations(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  return (
    <PlaysetItemSection<PlaysetLocationView>
      playsetId={props.playsetId}
      title={"Locations"}
      onCountChange={props.onCountChange}
      loadingText={"Loading locations…"}
      failedText={"Locations could not be loaded."}
      emptyText={"No locations yet."}
      noun={"location"}
      logTag={"PlaysetLocations"}
      listItems={listPlaysetLocations}
      deleteItem={(view) =>
        deletePlaysetLocation({ locationId: view.location.id })
      }
      itemIdOf={(view) => view.location.id}
      itemNameOf={(view) => view.location.name}
      sharedWithPlayersOf={(view) => view.location.shared_with_players}
      renderDetails={(view, views) => (
        <>
          <PlaysetItemImages
            playsetId={props.playsetId}
            itemId={view.location.id}
            filenames={view.location.image_filenames ?? []}
            name={view.location.name}
          />
          <PlaysetLocationMapPreview
            playsetId={props.playsetId}
            view={view}
            views={views}
          />
          <PlaysetItemGMDetails lines={locationGMDetailLines(view.gmDetails)} />
          <PlaysetItemNotes
            publicNote={view.publicNote}
            gmOnlyNote={view.gmOnlyNote}
          />
        </>
      )}
    />
  );
}
