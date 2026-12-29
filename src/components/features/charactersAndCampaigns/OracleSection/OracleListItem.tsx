import { Datasworn } from "@datasworn-community/core";
import { IconButton, ListItemText } from "@mui/material";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/DeleteOutline";
import { CATEGORY_VISIBILITY } from "./useFilterOracles";
import { useRoller } from "stores/appState/useRoller";
import { OracleListItemActionOpenDialogButton } from "./OracleListItemActionOpenDialogButton";
import { ListItemButtonWithSecondaryAction } from "./ListItemButtonWithSecondaryAction";
import { ToggleVisibilityButton } from "components/shared/ToggleVisibilityButton";
import { useStore } from "stores/store";
import { useState } from "react";
import { useReferenceMode } from "hooks/useReferenceMode";

export interface OracleListItemProps {
  oracleId: string;
  oracles: Record<string, Datasworn.OracleRollable>;
  visibleOracles: Record<string, boolean>;
  disabled?: boolean;
  collectionVisibility?: CATEGORY_VISIBILITY;
  actionIsHide?: boolean;
  hidden?: boolean;
  /** Edits this table by hand; the row shows its Edit button only when given. */
  onEditOracleTable?: (table: Datasworn.OracleRollableTable) => void;
  /** Removes this table; the row shows its Remove button only when given. */
  onRemoveOracleTable?: (table: Datasworn.OracleRollableTable) => void;
}

export function OracleListItem(props: OracleListItemProps) {
  const { oracleId, oracles, visibleOracles, disabled, collectionVisibility, actionIsHide, hidden, onEditOracleTable, onRemoveOracleTable } =
    props;
  const oracle = oracles[oracleId];
  const { rollOracleTable } = useRoller();
  const isReferenceMode = useReferenceMode();
  const openDialog = useStore((store) => store.appState.openDialog);

  const updateHiddenOracles = useStore(
    (store) => store.campaigns.currentCampaign.updateHiddenOracles
  );

  const [hideIsloading, setHideIsLoading] = useState(false);

  const onToggleVisibility = () => {
    setHideIsLoading(true);
    updateHiddenOracles(oracleId, !hidden)
      .catch(() => {
      })
      .finally(() => {
        setHideIsLoading(false);
      });
  };

  if(!actionIsHide && hidden) {
    return null;
  }

  if (
    (collectionVisibility !== CATEGORY_VISIBILITY.ALL &&
      !visibleOracles[oracleId]) ||
    !oracle
  ) {
    return null;
  }

  return (
    <ListItemButtonWithSecondaryAction
      secondaryAction={
        <>
          {onEditOracleTable && oracle.oracle_type.startsWith("table") ? (
            <IconButton
              aria-label={`Edit ${oracle.name}`}
              disabled={disabled}
              onClick={() =>
                onEditOracleTable(oracle as Datasworn.OracleRollableTable)
              }
              sx={{ minWidth: 44, minHeight: 44 }}
            >
              <EditIcon />
            </IconButton>
          ) : null}
          {onRemoveOracleTable && oracle.oracle_type.startsWith("table") ? (
            <IconButton
              aria-label={`Remove ${oracle.name}`}
              disabled={disabled}
              onClick={() =>
                onRemoveOracleTable(oracle as Datasworn.OracleRollableTable)
              }
              sx={{ minWidth: 44, minHeight: 44 }}
            >
              <DeleteIcon />
            </IconButton>
          ) : null}
          <OracleListItemActionOpenDialogButton
            item={oracle}
            disabled={disabled}
          />
          {actionIsHide && (
            <ToggleVisibilityButton
              onToggleVisibility={onToggleVisibility}
              loading={hideIsloading}
              hidden={hidden}
            />
          )}
        </>
      }
      disabled={disabled}
      onClick={
        isReferenceMode
          ? () => openDialog(oracle._id)
          : !actionIsHide
            ? () => rollOracleTable(oracle._id, true, false)
            : undefined
      }
      sx={{
        filter: hidden ? "grayscale(30%) opacity(70%)" : undefined
      }}
    >
      <ListItemText primary={oracle.name} />
    </ListItemButtonWithSecondaryAction>
  );
}
