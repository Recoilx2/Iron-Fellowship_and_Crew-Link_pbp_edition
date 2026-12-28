import { Datasworn } from "@datasworn-community/core";
import {
  Box,
  Collapse,
  IconButton,
  ListItem,
  ListItemButton,
  ListItemIcon,
} from "@mui/material";
import OpenIcon from "@mui/icons-material/ChevronRight";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/DeleteOutline";
import { useId, useState } from "react";
import { MoveContent } from "components/features/datasworn/MoveContent";

export interface MoveProps {
  move: Datasworn.Move;
  openMove: (move: Datasworn.Move) => void;
  disabled?: boolean;
  shouldExpandLocally?: boolean;
  /** Edits this move by hand; the row shows its Edit button only when given. */
  onEditMove?: (move: Datasworn.Move) => void;
  /** Removes this move; the row shows its Remove button only when given. */
  onRemoveMove?: (move: Datasworn.Move) => void;
}

export function Move(props: MoveProps) {
  const { move, openMove, disabled, shouldExpandLocally, onEditMove, onRemoveMove } =
    props;

  const [isOpen, setIsOpen] = useState(false);
  const contentId = useId();

  return (
    <>
      <ListItem
        id={move._id}
        sx={(theme) => ({
          "&:nth-of-type(even)": {
            backgroundColor: theme.palette.background.paperInlay,
          },
        })}
        disablePadding
      >
        <ListItemButton
          disabled={disabled}
          // In place, the move opens below its name; otherwise it opens the
          // move dialog.
          aria-expanded={shouldExpandLocally ? isOpen : undefined}
          aria-controls={shouldExpandLocally ? contentId : undefined}
          aria-haspopup={shouldExpandLocally ? undefined : "dialog"}
          onClick={() =>
            shouldExpandLocally
              ? setIsOpen((prevOpen) => !prevOpen)
              : openMove(move)
          }
          sx={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Box
            sx={(theme) => ({
              ...theme.typography.body2,
              color: theme.palette.text.primary,
            })}
          >
            {move.name}
          </Box>
          <ListItemIcon sx={{ minWidth: "unset" }}>
            <OpenIcon
              sx={(theme) => ({
                transform: `rotate(${isOpen ? "90deg" : "0deg"})`,
                transition: theme.transitions.create(["transform"], {
                  duration: theme.transitions.duration.shorter,
                }),
              })}
            />
          </ListItemIcon>
        </ListItemButton>
        {onEditMove || onRemoveMove ? (
          <Box sx={{ display: "flex", flexShrink: 0 }}>
            {onEditMove ? (
              <IconButton
                aria-label={`Edit ${move.name}`}
                onClick={() => onEditMove(move)}
                sx={{ minWidth: 44, minHeight: 44 }}
              >
                <EditIcon />
              </IconButton>
            ) : null}
            {onRemoveMove ? (
              <IconButton
                aria-label={`Remove ${move.name}`}
                onClick={() => onRemoveMove(move)}
                sx={{ minWidth: 44, minHeight: 44 }}
              >
                <DeleteIcon />
              </IconButton>
            ) : null}
          </Box>
        ) : null}
      </ListItem>
      <Collapse in={isOpen} id={contentId}>
        <Box
          bgcolor="background.paper"
          p={2}
          borderTop={1}
          borderBottom={1}
          borderColor={"divider"}
        >
          <MoveContent move={move} />
        </Box>
      </Collapse>
    </>
  );
}
