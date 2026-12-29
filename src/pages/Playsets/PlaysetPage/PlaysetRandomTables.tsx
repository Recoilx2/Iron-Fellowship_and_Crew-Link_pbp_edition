import { Typography } from "@mui/material";
import {
  deletePlaysetRandomTable,
  listPlaysetRandomTables,
} from "api-calls/playsets/playsetRandomTables";
import type { PlaysetRandomTableTableRow } from "api-calls/playsets/_getRef";
import { formatRangeText } from "../../../../supabase/functions/shared/playsetProposals";
import { PlaysetItemSection } from "./PlaysetItemSection";

/**
 * The playset page's Random tables section (#366): every random table
 * of the playset with its name, its die and its rows as ranges, shown
 * to the playset's creator only (the content area only renders this
 * for them). The creator deletes a random table here. Content arrives
 * through the builder or import (later tickets) -- there is no editing
 * by hand, and no rolling here.
 */
export function PlaysetRandomTables(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  return (
    <PlaysetItemSection<PlaysetRandomTableTableRow>
      playsetId={props.playsetId}
      title={"Random tables"}
      onCountChange={props.onCountChange}
      loadingText={"Loading random tables…"}
      failedText={"Random tables could not be loaded."}
      emptyText={"No random tables yet."}
      noun={"random table"}
      logTag={"PlaysetRandomTables"}
      deleteDescription={
        "Are you sure you want to delete this random table? This cannot be undone."
      }
      listItems={listPlaysetRandomTables}
      deleteItem={(view) =>
        deletePlaysetRandomTable({ randomTableId: view.id })
      }
      itemIdOf={(view) => view.id}
      itemNameOf={(view) => view.name}
      sharedWithPlayersOf={(view) => view.shared_with_players}
      renderDetails={(view) => (
        <>
          <Typography variant={"body2"} whiteSpace={"pre-wrap"}>
            {`Die: d${view.die_size ?? 100}`}
          </Typography>
          {view.rows.map((row) => (
            <Typography
              key={`${row.low}-${row.high}-${row.result}`}
              variant={"body2"}
              whiteSpace={"pre-wrap"}
            >
              {`${formatRangeText(row.low, row.high)}: ${row.result}`}
            </Typography>
          ))}
        </>
      )}
    />
  );
}
