import { Button, TextField } from "@mui/material";
import { PageHeader } from "components/shared/Layout/PageHeader";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";

export interface PlaysetHeaderProps {
  playset: PlaysetTableRow;
  isCreator: boolean;
  deleting: boolean;
  onDelete: () => void;
  onRename: (name: string) => void;
}

/**
 * The playset page's header (#362): the playset's name, plus its
 * creator's actions. Only the creator sees the actions, and edits
 * the name right here in the header, saving on blur. Later tickets
 * add one header action each here.
 */
export function PlaysetHeader(props: PlaysetHeaderProps) {
  const { playset, isCreator, deleting, onDelete, onRename } = props;

  return (
    <PageHeader
      label={
        isCreator ? (
          <TextField
            label={"Playset name"}
            defaultValue={playset.name}
            size={"small"}
            variant={"standard"}
            sx={{
              minWidth: 240,
              "& .MuiInputBase-input": { color: "inherit" },
              "& .MuiInputLabel-root": { color: "inherit" },
              "& .MuiInput-underline:before": { borderBottomColor: "inherit" },
            }}
            onBlur={(e) => {
              const name = e.currentTarget.value.trim();
              if (name && name !== playset.name) {
                onRename(name);
              }
            }}
          />
        ) : (
          playset.name
        )
      }
      actions={
        isCreator ? (
          <Button
            variant={"outlined"}
            color={"error"}
            size={"small"}
            aria-label={"Delete playset"}
            disabled={deleting}
            onClick={onDelete}
          >
            Delete
          </Button>
        ) : undefined
      }
    />
  );
}
