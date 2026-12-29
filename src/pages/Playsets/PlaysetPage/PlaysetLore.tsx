import { Typography } from "@mui/material";
import { listPlaysetLore } from "api-calls/playsets/listPlaysetLore";
import { deletePlaysetLore } from "api-calls/playsets/deletePlaysetLore";
import type { PlaysetLoreView } from "api-calls/playsets/_getRef";
import {
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";

/**
 * The playset page's Lore section (#365): every lore entry of the
 * playset with its name, its tags and its public and GM-only notes as
 * Markdown, shown to the playset's creator only (the content area
 * only renders this for them). The creator deletes a lore entry
 * here; its notes and stored images go with it. Content arrives
 * through the builder or import (later tickets) -- there is no
 * editing by hand.
 */
export function PlaysetLore(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  return (
    <PlaysetItemSection<PlaysetLoreView>
      playsetId={props.playsetId}
      title={"Lore"}
      onCountChange={props.onCountChange}
      loadingText={"Loading lore…"}
      failedText={"Lore could not be loaded."}
      emptyText={"No lore yet."}
      noun={"lore entry"}
      logTag={"PlaysetLore"}
      // Lore has notes and images but no GM details, so its prompt
      // names only what deleting it really loses.
      deleteDescription={
        "Are you sure you want to delete this lore entry? Its notes and images will be deleted too. This cannot be undone."
      }
      listItems={listPlaysetLore}
      deleteItem={(view) => deletePlaysetLore({ loreId: view.lore.id })}
      itemIdOf={(view) => view.lore.id}
      itemNameOf={(view) => view.lore.name}
      sharedWithPlayersOf={(view) => view.lore.shared_with_players}
      renderDetails={(view) => (
        <>
          {view.lore.tags.length > 0 && (
            <Typography variant={"body2"} whiteSpace={"pre-wrap"}>
              {`Tags: ${view.lore.tags.join(", ")}`}
            </Typography>
          )}
          <PlaysetItemImages
            playsetId={props.playsetId}
            itemId={view.lore.id}
            filenames={view.lore.image_filenames}
            name={view.lore.name}
          />
          <PlaysetItemNotes
            publicNote={view.publicNote}
            gmOnlyNote={view.gmOnlyNote}
          />
        </>
      )}
    />
  );
}
