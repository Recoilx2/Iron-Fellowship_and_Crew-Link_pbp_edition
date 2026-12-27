import { describe, expect, it } from "vitest";

import { renderHexCells, type HexCell } from "./hexGrid";

// Seam under test: where each hex cell of a map sits. The world map and
// the playset map preview both place their cells with this, so the two
// can't drift apart.
describe("renderHexCells", () => {
  const layout = {
    rows: 3,
    cols: 4,
    hexSize: 20,
    firstColOffset: 0,
    firstRowOffset: 0,
  };
  const collect = (l = layout): HexCell[][] => {
    const rows: HexCell[][] = [];
    renderHexCells(l, (cell) => {
      (rows[cell.row] ??= []).push(cell);
      return null;
    });
    return rows;
  };

  it("gives odd rows one fewer column than even rows", () => {
    const grid = collect();
    expect(grid.map((row) => row.length)).toEqual([4, 3, 4]);
  });

  it("puts the first cell one hex size in from the corner", () => {
    expect(collect()[0][0]).toEqual({ row: 0, col: 0, x: 20, y: 20 });
  });

  it("spaces columns a hex width apart and rows 1.5 hex sizes apart", () => {
    const grid = collect();
    expect(grid[0][1].x - grid[0][0].x).toBeCloseTo(20 * Math.sqrt(3));
    expect(grid[2][0].y - grid[0][0].y).toBeCloseTo(2 * 1.5 * 20);
  });

  it("shifts odd rows half a hex to the right", () => {
    const grid = collect();
    expect(grid[1][0].x - grid[0][0].x).toBeCloseTo((20 * Math.sqrt(3)) / 2);
    expect(grid[2][0].x).toBe(grid[0][0].x);
  });

  it("moves every cell by the first column and row offsets", () => {
    const shifted = collect({
      ...layout,
      firstColOffset: 7,
      firstRowOffset: 5,
    });
    expect(shifted[0][0]).toEqual({ row: 0, col: 0, x: 27, y: 25 });
  });
});
