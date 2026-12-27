/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { Datasworn } from "@datasworn-community/core";
import { OracleRollableTable } from "../OracleRollableTable";
import { OracleRollableColumn } from "../OracleRollableColumn";
import { OracleTableSharedResults } from "../OracleTableSharedResults";
import { OracleTableSharedRolls } from "../OracleTableSharedRolls";

/**
 * The oracle dialog prints a roll range one way (#683): one number for a
 * single face, otherwise "low - high", and nothing for a row without a roll.
 * Each of its four tables is pinned here through its real render, so the
 * shared range helper cannot change what the dialog shows.
 */

vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => (
    <span>{props.markdown}</span>
  ),
}));

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function render(element: React.ReactNode): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  containers.push(container);
  act(() => root.render(element));
  return container;
}

afterEach(() => {
  roots.splice(0).forEach((root) => act(() => root.unmount()));
  containers.splice(0).forEach((container) => container.remove());
});

function firstColumn(container: HTMLElement): (string | null)[] {
  return Array.from(container.querySelectorAll("tbody tr")).map(
    (tr) => tr.querySelector("td")?.textContent ?? null,
  );
}

const ROLLS = [
  { min: 1, max: 1 },
  { min: 2, max: 40 },
  { min: 41, max: 41 },
  null,
];
const EXPECTED = ["1", "2 - 40", "41", ""];

function rows(): unknown[] {
  return ROLLS.map((roll, index) => ({
    roll,
    text: `Result ${index}`,
    text2: null,
    text3: null,
  }));
}

describe("oracle dialog roll ranges", () => {
  it("prints each range in a rollable table", () => {
    const container = render(
      <OracleRollableTable
        oracle={
          {
            column_labels: { roll: "Roll", text: "Result" },
            oracle_type: "table_text",
            rows: rows(),
          } as unknown as Datasworn.OracleRollableTable
        }
      />,
    );
    expect(firstColumn(container)).toEqual(EXPECTED);
  });

  it("prints each range in a rollable column", () => {
    const container = render(
      <OracleRollableColumn
        oracle={
          {
            oracle_type: "column_text",
            rows: rows(),
          } as unknown as Datasworn.OracleColumnText
        }
      />,
    );
    expect(firstColumn(container)).toEqual(EXPECTED);
  });

  it("prints each range in a shared-results table", () => {
    const container = render(
      <OracleTableSharedResults
        oracle={
          {
            oracle_type: "table_shared_text",
            column_labels: { text: "Result" },
            contents: { first: { name: "First", rows: rows() } },
          } as unknown as Datasworn.OracleTableSharedText
        }
      />,
    );
    expect(firstColumn(container)).toEqual(EXPECTED);
  });

  it("prints each range in a shared-rolls table", () => {
    const container = render(
      <OracleTableSharedRolls
        oracle={
          {
            oracle_type: "table_shared_rolls",
            column_labels: { roll: "Roll" },
            contents: { first: { name: "First", rows: rows() } },
          } as unknown as Datasworn.OracleTableSharedRolls
        }
      />,
    );
    expect(firstColumn(container)).toEqual(EXPECTED);
  });
});
