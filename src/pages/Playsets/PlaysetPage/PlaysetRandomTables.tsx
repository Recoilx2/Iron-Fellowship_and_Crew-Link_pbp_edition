import { useCallback, useState } from "react";
import { Button, Chip, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import {
  deletePlaysetRandomTable,
  listPlaysetRandomTables,
} from "api-calls/playsets/playsetRandomTables";
import type { PlaysetRandomTableTableRow } from "api-calls/playsets/_getRef";
import { formatRangeText } from "../../../../supabase/functions/shared/playsetProposals";
import { PlaysetProposalEditForm } from "../PlaysetBuilderPage/PlaysetProposalEditForm";
import { randomTableProposalOf } from "./randomTableProposalOf";
import { PlaysetItemSection } from "./PlaysetItemSection";
import { usePlaysetAddSignal } from "./usePlaysetAddSignal";

/**
 * The playset page's Random tables section (#366), with hand-adding
 * and hand-editing (#745): every random table of the playset with
 * its name, its die and its rows as ranges, shown to the playset's
 * creator only (the content area only renders this for them). The
 * creator adds a table through the header's Add table button and
 * edits one through its row's Edit button, both opening the one
 * random table form in hand mode (its host `onSave` below is
 * unused there: the form saves through the adventure item save
 * call itself); a landed save closes the form and reloads the
 * section. The creator deletes a random table here. There is no
 * rolling here. A table that is not shared with players carries a
 * "GM only" chip in place of the sharing chip (#827); a shared
 * table keeps the "Players can see this" chip.
 */
export function PlaysetRandomTables(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
  /**
   * Bumped by the empty-state panel's Add table (#748) to open the
   * add form here, reusing this section's own Add action.
   */
  addSignal?: number;
}) {
  // The table being added (no view) or edited, or null while closed.
  const [editing, setEditing] = useState<{
    view?: PlaysetRandomTableTableRow;
  } | null>(null);
  const openAdd = useCallback(() => setEditing({}), []);
  usePlaysetAddSignal(props.addSignal, openAdd);
  // Bumped on a landed save so the section reloads its list.
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <>
      <PlaysetItemSection<PlaysetRandomTableTableRow>
        key={refreshKey}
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
        sharedWithPlayersOf={(view) =>
          view.shared_with_players || undefined
        }
        renderHeaderExtra={(view) =>
          view.shared_with_players ? undefined : (
            <Chip
              size={"small"}
              variant={"outlined"}
              icon={<VisibilityOffIcon />}
              label={"GM only"}
              sx={{ maxWidth: "100%", flexShrink: 0 }}
            />
          )
        }
        onEditItem={(view) => setEditing({ view })}
        headerAction={
          <Button
            variant={"outlined"}
            startIcon={<AddIcon />}
            onClick={openAdd}
            sx={{ minHeight: 44 }}
          >
            Add table
          </Button>
        }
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
      {editing && (
        <PlaysetProposalEditForm
          proposal={
            editing.view
              ? randomTableProposalOf(editing.view)
              : { kind: "random-table", name: "", rows: [] }
          }
          onSave={async () => undefined}
          onCancel={() => setEditing(null)}
          handMode={{
            playsetId: props.playsetId,
            itemId: editing.view?.id,
            sharedWithPlayers:
              editing.view?.shared_with_players ?? false,
            title: editing.view
              ? `Edit ${editing.view.name}`
              : "Add table",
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
