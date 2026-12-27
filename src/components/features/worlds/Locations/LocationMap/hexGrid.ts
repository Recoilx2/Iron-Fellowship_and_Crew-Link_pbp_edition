import type { ReactNode } from "react";
import { getColumnCountForRow } from "./mapDimensions";

/** Where each hex cell of a map sits, shared by the world map and the playset preview. */

export interface HexGridLayout {
  rows: number;
  cols: number;
  hexSize: number;
  firstColOffset: number;
  firstRowOffset: number;
}

export interface HexCell {
  row: number;
  col: number;
  x: number;
  y: number;
}

/**
 * Renders every hex cell of the grid, row by row, passing each cell's
 * row, column and centre point (odd rows sit half a hex to the right).
 */
export function renderHexCells(
  layout: HexGridLayout,
  renderCell: (cell: HexCell) => ReactNode
): ReactNode[][] {
  const { rows, cols, hexSize, firstColOffset, firstRowOffset } = layout;
  const verticalSpacing = 1.5 * hexSize;
  const horizontalSpacing = hexSize * Math.sqrt(3);
  const offsetX = (hexSize * Math.sqrt(3)) / 2;
  return new Array(rows).fill(0).map((_, row) =>
    new Array(getColumnCountForRow(cols, row)).fill(0).map((_, col) =>
      renderCell({
        row,
        col,
        x:
          col * horizontalSpacing +
          (row % 2 === 1 ? offsetX : 0) +
          hexSize +
          firstColOffset,
        y: row * verticalSpacing + hexSize + firstRowOffset,
      })
    )
  );
}
