import { useCallback, useState } from "react";
import { Button, Chip, Typography, capitalize } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import type { PlaysetNPCView } from "api-calls/playsets/_getRef";
import {
  PLAYSET_NPC_GM_LABELS,
  gmDetailLines,
} from "../PlaysetBuilderPage/playsetProposalFieldLabels";
import { PlaysetProposalEditForm } from "../PlaysetBuilderPage/PlaysetProposalEditForm";
import { npcProposalOf } from "./npcProposalOf";
import {
  PlaysetItemGMDetails,
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";
import { usePlaysetAddSignal } from "./usePlaysetAddSignal";

/**
 * The playset page's NPCs section (#364), with hand-adding and
 * hand-editing (#743): every NPC of the playset with its name, its
 * rank chip, its voice, its GM details and its public and GM-only
 * notes as Markdown, shown to the playset's creator only (the
 * content area only renders this for them). The creator adds an NPC
 * through the header's Add person button and edits one through its
 * row's Edit button, both opening the one NPC form in hand mode
 * (its host `onSave` below is unused there: the form saves through
 * the adventure item save call itself); a landed save closes the
 * form and reloads the section. The creator deletes an NPC here;
 * its GM details, notes and stored images go with it.
 */
export function PlaysetNPCs(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
  /**
   * Bumped by the empty-state panel's Add person (#748) to open the
   * add form here, reusing this section's own Add action.
   */
  addSignal?: number;
}) {
  // The NPC being added (no view) or edited, or null while closed.
  const [editing, setEditing] = useState<{ view?: PlaysetNPCView } | null>(
    null
  );
  const openAdd = useCallback(() => setEditing({}), []);
  usePlaysetAddSignal(props.addSignal, openAdd);
  // Bumped on a landed save so the section reloads its list.
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <>
      <PlaysetItemSection<PlaysetNPCView>
        key={refreshKey}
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
        onEditItem={(view) => setEditing({ view })}
        headerAction={
          <Button
            variant={"outlined"}
            startIcon={<AddIcon />}
            onClick={openAdd}
            sx={{ minHeight: 44 }}
          >
            Add person
          </Button>
        }
        renderHeaderExtra={(view) =>
          view.npc.rank ? (
            <Chip
              size={"small"}
              variant={"outlined"}
              label={capitalize(view.npc.rank)}
              sx={{ maxWidth: "100%", flexShrink: 0 }}
            />
          ) : null
        }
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
      {editing && (
        <PlaysetProposalEditForm
          proposal={
            editing.view
              ? npcProposalOf(editing.view)
              : { kind: "npc", name: "" }
          }
          onSave={async () => undefined}
          onCancel={() => setEditing(null)}
          handMode={{
            playsetId: props.playsetId,
            itemId: editing.view?.npc.id,
            sharedWithPlayers:
              editing.view?.npc.shared_with_players ?? false,
            title: editing.view
              ? `Edit ${editing.view.npc.name}`
              : "Add person",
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
