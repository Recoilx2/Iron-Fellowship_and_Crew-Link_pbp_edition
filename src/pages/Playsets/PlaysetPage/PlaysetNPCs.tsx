import { Typography } from "@mui/material";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import type {
  PlaysetNPCGMDetailsTableRow,
  PlaysetNPCView,
} from "api-calls/playsets/_getRef";
import {
  PlaysetItemGMDetails,
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";

function npcGMDetailLines(
  gmDetails: PlaysetNPCGMDetailsTableRow | undefined
): string[] {
  if (!gmDetails) {
    return [];
  }
  return [
    ...(gmDetails.goal ? [`Goal: ${gmDetails.goal}`] : []),
    ...(gmDetails.role ? [`Role: ${gmDetails.role}`] : []),
    ...(gmDetails.descriptor ? [`Descriptor: ${gmDetails.descriptor}`] : []),
    ...(gmDetails.disposition
      ? [`Disposition: ${gmDetails.disposition}`]
      : []),
    ...(gmDetails.activity ? [`Activity: ${gmDetails.activity}`] : []),
    ...(gmDetails.first_look ? [`First look: ${gmDetails.first_look}`] : []),
    ...(gmDetails.revealed_aspect
      ? [`Revealed aspect: ${gmDetails.revealed_aspect}`]
      : []),
  ];
}

/**
 * The playset page's NPCs section (#364): every NPC of the playset
 * with its name, its voice, its GM details and its public and GM-only
 * notes as Markdown, shown to the playset's creator only (the content
 * area only renders this for them). The creator deletes an NPC here;
 * its GM details, notes and stored images go with it. Content arrives
 * through the builder or import (later tickets) -- there is no editing
 * by hand.
 */
export function PlaysetNPCs(props: { playsetId: string }) {
  return (
    <PlaysetItemSection<PlaysetNPCView>
      playsetId={props.playsetId}
      title={"NPCs"}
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
          <PlaysetItemGMDetails lines={npcGMDetailLines(view.gmDetails)} />
          <PlaysetItemNotes
            publicNote={view.publicNote}
            gmOnlyNote={view.gmOnlyNote}
          />
        </>
      )}
    />
  );
}
