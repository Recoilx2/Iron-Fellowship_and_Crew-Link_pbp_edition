import { Typography } from "@mui/material";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import type { PlaysetNPCView } from "api-calls/playsets/_getRef";
import {
  PLAYSET_NPC_GM_LABELS,
  gmDetailLines,
} from "../PlaysetBuilderPage/playsetProposalFieldLabels";
import {
  PlaysetItemGMDetails,
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";

/**
 * The playset page's NPCs section (#364): every NPC of the playset
 * with its name, its voice, its GM details and its public and GM-only
 * notes as Markdown, shown to the playset's creator only (the content
 * area only renders this for them). The creator deletes an NPC here;
 * its GM details, notes and stored images go with it. Content arrives
 * through the builder or import (later tickets) -- there is no editing
 * by hand.
 */
export function PlaysetNPCs(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  return (
    <PlaysetItemSection<PlaysetNPCView>
      playsetId={props.playsetId}
      title={"NPCs"}
      onCountChange={props.onCountChange}
      loadingText={"Loading NPCs…"}
      failedText={"NPCs could not be loaded."}
      emptyText={"No NPCs yet."}
      noun={"NPC"}
      logTag={"PlaysetNPCs"}
      listItems={listPlaysetNPCs}
      deleteItem={(view) => deletePlaysetNPC({ npcId: view.npc.id })}
      itemIdOf={(view) => view.npc.id}
      itemNameOf={(view) => view.npc.name}
      sharedWithPlayersOf={(view) => view.npc.shared_with_players}
      renderDetails={(view) => (
        <>
          {view.npc.voice && (
            <Typography variant={"body2"} whiteSpace={"pre-wrap"}>
              {`Voice: ${view.npc.voice}`}
            </Typography>
          )}
          <PlaysetItemImages
            playsetId={props.playsetId}
            itemId={view.npc.id}
            filenames={view.npc.image_filenames ?? []}
            name={view.npc.name}
          />
          <PlaysetItemGMDetails lines={gmDetailLines(PLAYSET_NPC_GM_LABELS, view.gmDetails)} />
          <PlaysetItemNotes
            publicNote={view.publicNote}
            gmOnlyNote={view.gmOnlyNote}
          />
        </>
      )}
    />
  );
}
