import { Box, Collapse } from "@mui/material";
import { useId, useMemo, useState } from "react";
import { CollapsibleSectionHeader } from "../CollapsibleSectionHeader";
import { CATEGORY_VISIBILITY } from "./useFilterMoves";
import { Datasworn } from "@datasworn-community/core";
import { Move } from "./Move";

export interface MoveCategoryProps {
  category: Datasworn.MoveCategory;
  moveMap: Record<string, Datasworn.Move>;
  openMove: (move: Datasworn.Move) => void;
  forceOpen?: boolean;
  visibleCategories: Record<string, CATEGORY_VISIBILITY>;
  visibleMoves: Record<string, boolean>;
  shouldExpandLocally?: boolean;
  /** Edits a move by hand; each row shows its Edit button only when given. */
  onEditMove?: (move: Datasworn.Move) => void;
  /** Removes a move; each row shows its Remove button only when given. */
  onRemoveMove?: (move: Datasworn.Move) => void;
}

export function MoveCategory(props: MoveCategoryProps) {
  const {
    category,
    moveMap,
    openMove,
    forceOpen,
    visibleCategories,
    visibleMoves,
    shouldExpandLocally,
    onEditMove,
    onRemoveMove,
  } = props;

  const [isExpanded, setIsExpanded] = useState(false);
  const contentsId = useId();

  const isExpandedOrForced = isExpanded || forceOpen;

  const contents = category.contents;

  const moveIds = useMemo(() => {
    return Object.values(contents ?? {}).map((move) => move._id);
  }, [contents]);

  if (visibleCategories[category._id] === CATEGORY_VISIBILITY.HIDDEN) {
    return null;
  }

  return (
    <>
      <CollapsibleSectionHeader
        open={isExpanded}
        forcedOpen={forceOpen}
        toggleOpen={() => !forceOpen && setIsExpanded((prev) => !prev)}
        text={category.name}
        controlsId={contentsId}
      />

      <Collapse in={isExpandedOrForced} id={contentsId}>
        <Box
          sx={{
            mb: isExpandedOrForced ? 0.5 : 0,
          }}
        >
          {moveIds.map((moveId, index) =>
            visibleCategories[category._id] === CATEGORY_VISIBILITY.ALL ||
            visibleMoves[moveId] === true ? (
              <Move
                key={index}
                move={moveMap[moveId]}
                disabled={!isExpandedOrForced}
                openMove={openMove}
                shouldExpandLocally={shouldExpandLocally}
                onEditMove={onEditMove}
                onRemoveMove={onRemoveMove}
              />
            ) : null,
          )}
        </Box>
      </Collapse>
    </>
  );
}
