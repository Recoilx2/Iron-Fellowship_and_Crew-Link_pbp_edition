import { useCallback, useState } from "react";
import { Button, Box, Chip, Typography, capitalize } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { listPlaysetThreats } from "api-calls/playsets/listPlaysetThreats";
import { deletePlaysetThreat } from "api-calls/playsets/deletePlaysetThreat";
import type { PlaysetThreatView } from "api-calls/playsets/listPlaysetThreats";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { MenaceTrack } from "components/features/threats/MenaceTrack";
import {
  ThreatForm,
  type ThreatValues,
} from "components/features/threats/ThreatForm";
import { filledBoxes } from "../../../../supabase/functions/shared/menaceAmounts";
import {
  HidePlaysetItemHeaderActionsContext,
  PlaysetItemSection,
} from "./PlaysetItemSection";
import { adventureThreatAdapter } from "./adventureThreatAdapter";
import { threatValuesOf } from "./threatValuesOf";

/** "0 boxes", "1 box": a starting menace, in ticks, as boxes of the track. */
function boxesInWords(ticks: number): string {
  const boxes = filledBoxes(ticks);
  return boxes === 1 ? "1 box" : `${boxes} boxes`;
}

/**
 * The adventure page's Threats section (#840, user stories 3 and 20):
 * every threat the creator built by hand, in the adventure's order,
 * each with its name, its rank chip, a status chip ("Hidden until
 * revealed" or "Revealed when a campaign starts"), its starting menace
 * on the app's ten-box progress track and its goal, plus Edit and
 * Delete for the creator. Add threat sits at the top right of the
 * section's panel. Add and Edit open the one threat form (#840) in the
 * shared form frame, with this adventure's save adapter; a landed save
 * closes the form and reloads the section. Delete asks first. Threat
 * pictures are the library picker ticket's, so nothing here shows
 * them. The count the section lists feeds the section list and the
 * phone hub, as every item section's does.
 */
export function PlaysetThreats(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  // The threat being added (no values) or edited, or null while closed.
  const [editing, setEditing] = useState<{ threat?: ThreatValues } | null>(
    null
  );
  const openAdd = useCallback(() => setEditing({}), []);
  const closeForm = useCallback(() => setEditing(null), []);
  // Bumped on a landed save so the section reloads its list.
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <>
      {/*
       * The empty adventure's panel (#748) offers the first person,
       * place, lore entry and table, and hides each section's own Add
       * button while it shows so no Add name appears twice. It offers
       * no threat, so this section keeps its own Add threat: without
       * it a brand-new adventure could never gain its first threat
       * (the browser spec caught exactly that).
       */}
      <HidePlaysetItemHeaderActionsContext.Provider value={false}>
        <PlaysetItemSection<PlaysetThreatView>
          key={refreshKey}
          playsetId={props.playsetId}
          title={"Threats"}
          onCountChange={props.onCountChange}
          loadingText={"Loading threats…"}
          failedText={"Threats could not be loaded."}
          emptyText={"No threats yet."}
          noun={"threat"}
          deleteDescription={
            "Are you sure you want to delete this threat? Its goal, what happens when its track fills and its notes are deleted too. This cannot be undone."
          }
          logTag={"PlaysetThreats"}
          listItems={listPlaysetThreats}
          deleteItem={(view) =>
            deletePlaysetThreat({ threatId: view.threat.id })
          }
          itemIdOf={(view) => view.threat.id}
          itemNameOf={(view) => view.threat.name}
          sharedWithPlayersOf={(view) => view.threat.shared_with_players}
          sharedChipLabel={"Revealed when a campaign starts"}
          unsharedChipLabel={"Hidden until revealed"}
          onEditItem={(view) => setEditing({ threat: threatValuesOf(view) })}
          headerAction={
            <Button
              variant={"outlined"}
              startIcon={<AddIcon />}
              onClick={openAdd}
              sx={{ minHeight: 44 }}
            >
              Add threat
            </Button>
          }
          renderHeaderExtra={(view) =>
            view.threat.rank ? (
              <Chip
                size={"small"}
                variant={"outlined"}
                label={capitalize(view.threat.rank)}
                sx={{ maxWidth: "100%", flexShrink: 0 }}
              />
            ) : null
          }
          renderDetails={(view) => (
            <>
              {view.gmDetails?.goal && (
                <Typography variant={"body2"} color={"text.secondary"}>
                  {view.gmDetails.goal}
                </Typography>
              )}
              <MenaceTrack
                name={view.threat.name}
                ticks={view.threat.menace_ticks}
              />
              <Typography variant={"body2"} color={"text.secondary"}>
                {`Menace starts at ${boxesInWords(view.threat.menace_ticks)}.`}
              </Typography>
              {view.gmDetails?.when_full && (
                <Box>
                  <Typography variant={"subtitle2"} component={"h4"}>
                    When it is full
                  </Typography>
                  <MarkdownRenderer markdown={view.gmDetails.when_full} />
                </Box>
              )}
            </>
          )}
        />
        {editing && (
          <ThreatForm
            // One form per threat it opens for: its fields start from
            // the threat it was opened with, never from the last one.
            key={editing.threat?.id ?? "new"}
            {...(editing.threat ? { threat: editing.threat } : {})}
            adapter={adventureThreatAdapter(props.playsetId)}
            title={
              editing.threat ? `Edit ${editing.threat.name}` : "Add threat"
            }
            onCancel={closeForm}
            onSaved={() => {
              closeForm();
              setRefreshKey((key) => key + 1);
            }}
          />
        )}
      </HidePlaysetItemHeaderActionsContext.Provider>
    </>
  );
}
