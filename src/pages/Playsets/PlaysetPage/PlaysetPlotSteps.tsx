import { Typography } from "@mui/material";
import {
  deletePlaysetPlotStep,
  listPlaysetPlotSteps,
  reorderPlaysetPlotSteps,
} from "api-calls/playsets/playsetPlotSteps";
import type { PlaysetPlotStepTableRow } from "api-calls/playsets/_getRef";
import { PlaysetItemGMDetails, PlaysetItemSection } from "./PlaysetItemSection";

/**
 * The playset page's Plot steps section (#367): every plot step of
 * the playset in story order -- its title, its summary and its
 * GM-only details -- shown to the playset's creator only (the
 * content area only renders this for them). The creator moves a
 * step up or down and deletes a step here; reordering changes only
 * positions and keeps every step. Ticking a step done happens in
 * play, on the world the playset is copied into (#370), so a step's
 * done flag shows here but is never edited. The section shell --
 * load state, move controls and confirm-delete -- is the shared
 * one every other playset kind uses.
 */
export function PlaysetPlotSteps(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  return (
    <PlaysetItemSection<PlaysetPlotStepTableRow>
      playsetId={props.playsetId}
      title={"Plot steps"}
      onCountChange={props.onCountChange}
      loadingText={"Loading plot steps…"}
      failedText={"Plot steps could not be loaded."}
      emptyText={"No plot steps yet."}
      noun={"plot step"}
      logTag={"PlaysetPlotSteps"}
      deleteDescription={
        "Are you sure you want to delete this plot step? This cannot be undone."
      }
      listItems={listPlaysetPlotSteps}
      deleteItem={(view) => deletePlaysetPlotStep({ plotStepId: view.id })}
      itemIdOf={(view) => view.id}
      itemNameOf={(view) => view.title}
      sharedWithPlayersOf={() => undefined}
      renderHeaderExtra={(view) =>
        view.done ? (
          <Typography variant={"body2"} color={"text.secondary"}>
            Done
          </Typography>
        ) : null
      }
      moveItem={async (orderedViews) => {
        await reorderPlaysetPlotSteps({
          playsetId: props.playsetId,
          orderedPlotStepIds: orderedViews.map((view) => view.id),
        });
        return orderedViews.map((view, position) => ({
          ...view,
          sort_order: position,
        }));
      }}
      renderDetails={(view) => (
        <>
          {view.summary && (
            <Typography variant={"body2"} whiteSpace={"pre-wrap"}>
              {view.summary}
            </Typography>
          )}
          <PlaysetItemGMDetails
            lines={view.details ? [view.details] : []}
          />
        </>
      )}
    />
  );
}
