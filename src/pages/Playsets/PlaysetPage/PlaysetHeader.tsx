import { Box, Button, TextField } from "@mui/material";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "components/shared/Layout/PageHeader";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";
import { constructPlaysetBuilderPath } from "../routes";

export interface PlaysetHeaderProps {
  playset: PlaysetTableRow;
  isCreator: boolean;
  deleting: boolean;
  onDelete: () => void;
  onRename: (name: string) => void;
  /** Opens the create-campaign form for this playset (#391); set for
   * any signed-in user, creator or not. */
  onStartCampaign?: () => void;
  /** Opens the export dialog for this playset (#385); shown to the
   * creator only, like the other creator actions. */
  onExport?: () => void;
}

/**
 * The playset page's header (#362): the playset's name, plus its
 * actions. Only the creator sees Delete, edits the name right here
 * in the header (saving on blur) and sees Open builder, to the
 * builder for this playset (#376), and Export, to download the
 * playset as a zip (#385); any signed-in user sees Start
 * campaign (#391). Later tickets add one header action each here.
 */
export function PlaysetHeader(props: PlaysetHeaderProps) {
  const {
    playset,
    isCreator,
    deleting,
    onDelete,
    onRename,
    onStartCampaign,
    onExport,
  } = props;

  // The name field is controlled so a blur that saves nothing (a blank
  // or unchanged name) can put the saved name back in the field.
  const [name, setName] = useState(playset.name);
  useEffect(() => {
    setName(playset.name);
  }, [playset.name]);

  return (
    <PageHeader
      label={
        isCreator ? (
          <TextField
            label={"Playset name"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            size={"small"}
            variant={"standard"}
            sx={{
              minWidth: 240,
              "& .MuiInputBase-input": { color: "inherit" },
              "& .MuiInputLabel-root": { color: "inherit" },
              "& .MuiInput-underline:before": { borderBottomColor: "inherit" },
            }}
            onBlur={(e) => {
              const trimmed = e.currentTarget.value.trim();
              if (trimmed && trimmed !== playset.name) {
                onRename(trimmed);
              } else {
                // A blank or unchanged name saves nothing; the field
                // goes back to the saved name.
                setName(playset.name);
              }
            }}
          />
        ) : (
          playset.name
        )
      }
      actions={
        onStartCampaign || isCreator ? (
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            {onStartCampaign && (
              <Button
                variant={"contained"}
                size={"small"}
                aria-label={"Start campaign"}
                onClick={onStartCampaign}
              >
                Start campaign
              </Button>
            )}
            {isCreator && (
              <Button
                component={Link}
                to={constructPlaysetBuilderPath(playset.id)}
                variant={"contained"}
                size={"small"}
                aria-label={`Open builder for ${playset.name}`}
              >
                Open builder
              </Button>
            )}
            {isCreator && onExport && (
              <Button
                variant={"contained"}
                size={"small"}
                aria-label={"Export playset"}
                onClick={onExport}
              >
                Export
              </Button>
            )}
            {isCreator && (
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
            )}
          </Box>
        ) : undefined
      }
    />
  );
}
