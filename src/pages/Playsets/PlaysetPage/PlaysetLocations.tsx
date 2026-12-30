import { useCallback, useState } from "react";
import { Button } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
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
import { PlaysetProposalEditForm } from "../PlaysetBuilderPage/PlaysetProposalEditForm";
import { locationProposalOf } from "./locationLoreProposalOf";
import { PlaysetLocationMapPreview } from "./PlaysetLocationMapPreview";
import {
  PlaysetItemGMDetails,
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";
import { usePlaysetAddSignal } from "./usePlaysetAddSignal";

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
 * The playset page's Locations section (#363), with hand-adding and
 * hand-editing (#744): every location of the playset with its name,
 * shared flag, GM details and its public and GM-only notes as
 * Markdown, shown to the playset's creator only (the content area
 * only renders this for them). The creator adds a place through
 * the header's Add place button and edits one through its row's
 * Edit button, both opening the one place form in hand mode (its
 * host `onSave` below is unused there: the form saves through the
 * adventure item save call itself); a landed save closes the form
 * and reloads the section. An edit changes only the fields the
 * form shows, so the place's pictures, map, map background and
 * parent place stay as they are. The creator deletes a location
 * here; its GM details, notes and stored images go with it.
 */
export function PlaysetLocations(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
  /**
   * Bumped by the empty-state panel's Add place (#748) to open the
   * add form here, reusing this section's own Add action.
   */
  addSignal?: number;
}) {
  // The place being added (no view) or edited, or null while closed.
  const [editing, setEditing] = useState<{ view?: PlaysetLocationView } | null>(
    null
  );
  const openAdd = useCallback(() => setEditing({}), []);
  usePlaysetAddSignal(props.addSignal, openAdd);
  // Bumped on a landed save so the section reloads its list.
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <>
      <PlaysetItemSection<PlaysetLocationView>
        key={refreshKey}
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
        onEditItem={(view) => setEditing({ view })}
        headerAction={
          <Button
            variant={"outlined"}
            startIcon={<AddIcon />}
            onClick={openAdd}
            sx={{ minHeight: 44 }}
          >
            Add place
          </Button>
        }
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
      {editing && (
        <PlaysetProposalEditForm
          proposal={
            editing.view
              ? locationProposalOf(editing.view)
              : { kind: "location", name: "" }
          }
          onSave={async () => undefined}
          onCancel={() => setEditing(null)}
          handMode={{
            playsetId: props.playsetId,
            itemId: editing.view?.location.id,
            sharedWithPlayers:
              editing.view?.location.shared_with_players ?? false,
            title: editing.view
              ? `Edit ${editing.view.location.name}`
              : "Add place",
            onSaved: () => {
              setEditing(null);
              setRefreshKey((key) => key + 1);
            },
          }}
        />
      )}
    </>
  );
}
