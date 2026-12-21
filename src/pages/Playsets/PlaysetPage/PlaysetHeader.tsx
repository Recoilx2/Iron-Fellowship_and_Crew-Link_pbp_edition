import { Button } from "@mui/material";
import { PageHeader } from "components/shared/Layout/PageHeader";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";

export interface PlaysetHeaderProps {
  playset: PlaysetTableRow;
  isCreator: boolean;
  deleting: boolean;
  onDelete: () => void;
}

/**
 * The playset page's header (#362): the playset's name, plus its
 * creator's actions. Later tickets add one header action each here;
 * only the creator sees any of them.
 */
export function PlaysetHeader(props: PlaysetHeaderProps) {
  const { playset, isCreator, deleting, onDelete } = props;

  return (
    <PageHeader
      label={playset.name}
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
