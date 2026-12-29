import { useState } from "react";
import { Button, Chip, Typography, capitalize } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import type { PlaysetNPCView } from "api-calls/playsets/_getRef";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  PLAYSET_NPC_RANKS,
  type PlaysetNPCProposal,
  type PlaysetNPCRank,
} from "../../../../supabase/functions/shared/playsetProposals";
import {
  PLAYSET_NPC_GM_LABELS,
  gmDetailLines,
} from "../PlaysetBuilderPage/playsetProposalFieldLabels";
import { PlaysetProposalEditForm } from "../PlaysetBuilderPage/PlaysetProposalEditForm";
import {
  PlaysetItemGMDetails,
  PlaysetItemImages,
  PlaysetItemNotes,
  PlaysetItemSection,
} from "./PlaysetItemSection";

/**
 * One NPC's notes as Markdown, converted the way export converts
 * stored note content (#743), so a hand edit opens showing the same
 * Markdown the page renders -- never the stored bytes.
 */
function noteMarkdownOf(content: Uint8Array): string {
  return yjsUpdateToMarkdown(content);
}

/**
 * The proposal an NPC view opens its hand edit with (#743): its
 * name, rank, voice and GM details (the stored snake-case columns
 * back to the proposal's camel-case fields), and its notes as
 * Markdown. Pictures are not the form's to touch: an edit changes
 * only the fields the form shows, so they stay as they are.
 */
function npcProposalOf(view: PlaysetNPCView): PlaysetNPCProposal {
  const proposal: PlaysetNPCProposal = {
    kind: "npc",
    name: view.npc.name,
  };
  if (view.npc.voice) {
    proposal.voice = view.npc.voice;
  }
  if (
    view.npc.rank &&
    (PLAYSET_NPC_RANKS as readonly string[]).includes(view.npc.rank)
  ) {
    proposal.rank = view.npc.rank as PlaysetNPCRank;
  }
  if (view.gmDetails) {
    const gmDetails: PlaysetNPCProposal["gmDetails"] = {};
    const row = view.gmDetails as unknown as Record<string, unknown>;
    for (const [field] of PLAYSET_NPC_GM_LABELS) {
      const column = field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      const value = row[column];
      if (typeof value === "string" && value.length > 0) {
        gmDetails[field as keyof NonNullable<PlaysetNPCProposal["gmDetails"]>] =
          value;
      }
    }
    if (Object.keys(gmDetails).length > 0) {
      proposal.gmDetails = gmDetails;
    }
  }
  const notes: NonNullable<PlaysetNPCProposal["notes"]> = {};
  if (view.publicNote?.content) {
    const markdown = noteMarkdownOf(view.publicNote.content);
    if (markdown) notes.public = markdown;
  }
  if (view.gmOnlyNote?.content) {
    const markdown = noteMarkdownOf(view.gmOnlyNote.content);
    if (markdown) notes.gmOnly = markdown;
  }
  if (Object.keys(notes).length > 0) {
    proposal.notes = notes;
  }
  return proposal;
}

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
}) {
  // The NPC being added (no view) or edited, or null while closed.
  const [editing, setEditing] = useState<{ view?: PlaysetNPCView } | null>(
    null
  );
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
            onClick={() => setEditing({})}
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
