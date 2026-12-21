import { describe, expect, it } from "vitest";

import { isCellOutOfBounds } from "./mapDimensions";

// Seam under test: which cells belong to a map. The token tools refuse
// a move (or placement) onto a cell this calls out of bounds, and odd
// rows hold one fewer column than even rows.
describe("isCellOutOfBounds", () => {
  it("accepts the cells of a 3 by 4 map", () => {
    expect(isCellOutOfBounds(0, 0, 3, 4)).toBe(false);
    expect(isCellOutOfBounds(2, 3, 3, 4)).toBe(false);
    // Row 1 is a short row: with 4 columns it holds columns 0-2.
    expect(isCellOutOfBounds(1, 2, 3, 4)).toBe(false);
  });

  it("refuses cells past the rows or columns", () => {
    expect(isCellOutOfBounds(3, 0, 3, 4)).toBe(true);
    expect(isCellOutOfBounds(0, 4, 3, 4)).toBe(true);
    expect(isCellOutOfBounds(1, 3, 3, 4)).toBe(true);
  });

  it("refuses negative cells", () => {
    expect(isCellOutOfBounds(-1, 0, 3, 4)).toBe(true);
    expect(isCellOutOfBounds(0, -1, 3, 4)).toBe(true);
  });
});
