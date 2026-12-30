import { useCallback, useState } from "react";
import { Button, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { listPlaysetLore } from "api-calls/playsets/listPlaysetLore";
import { deletePlaysetLore } from "api-calls/playsets/deletePlaysetLore";
import type { PlaysetLoreView } from "api-calls/playsets/_getRef";
import { PlaysetProposalEditForm } from "../PlaysetBuilderPage/PlaysetProposalEditForm";
import { loreProposalOf } from "./locationLoreProposalOf";
import {
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";
import { usePlaysetAddSignal } from "./usePlaysetAddSignal";

/**
 * The playset page's Lore section (#365), with hand-adding and
 * hand-editing (#744): every lore entry of the playset with its
 * name, its tags and its public and GM-only notes as Markdown,
 * shown to the playset's creator only (the content area only
 * renders this for them). The creator adds a lore entry through
 * the header's Add lore entry button and edits one through its
 * row's Edit button, both opening the one lore form in hand mode
 * (its host `onSave` below is unused there: the form saves
 * through the adventure item save call itself); a landed save
 * closes the form and reloads the section. The creator deletes a
 * lore entry here; its notes and stored images go with it.
 */
export function PlaysetLore(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
  /**
   * Bumped by the empty-state panel's Add lore entry (#748) to open
   * the add form here, reusing this section's own Add action.
   */
  addSignal?: number;
}) {
  // The lore entry being added (no view) or edited, or null while closed.
  const [editing, setEditing] = useState<{ view?: PlaysetLoreView } | null>(
    null
  );
  const openAdd = useCallback(() => setEditing({}), []);
  usePlaysetAddSignal(props.addSignal, openAdd);
  // Bumped on a landed save so the section reloads its list.
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <>
      <PlaysetItemSection<PlaysetLoreView>
        key={refreshKey}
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
        onEditItem={(view) => setEditing({ view })}
        headerAction={
          <Button
            variant={"outlined"}
            startIcon={<AddIcon />}
            onClick={openAdd}
            sx={{ minHeight: 44 }}
          >
            Add lore entry
          </Button>
        }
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
      {editing && (
        <PlaysetProposalEditForm
          proposal={
            editing.view
              ? loreProposalOf(editing.view)
              : { kind: "lore", name: "" }
          }
          onSave={async () => undefined}
          onCancel={() => setEditing(null)}
          handMode={{
            playsetId: props.playsetId,
            itemId: editing.view?.lore.id,
            sharedWithPlayers: editing.view?.lore.shared_with_players ?? false,
            title: editing.view
              ? `Edit ${editing.view.lore.name}`
              : "Add lore entry",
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
