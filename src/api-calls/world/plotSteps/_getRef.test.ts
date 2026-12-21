import { describe, expect, it } from "vitest";

import {
  plotStepPayloadToChange,
  plotStepRowToDocument,
  plotStepUpdateToColumns,
  type PlotStepRow,
} from "./_getRef";

const row: PlotStepRow = {
  id: "step-1",
  world_id: "world-1",
  title: "The bell tolls",
  summary: "The harbor bell rings at noon.",
  details: "The ferryman knows whose funeral it is.",
  sort_order: 10,
  done: false,
  created_at: "2026-12-20T10:00:00.000Z",
  updated_at: "2026-12-20T11:00:00.000Z",
};

describe("world plot step row mapping", () => {
  it("maps a row to its document", () => {
    const doc = plotStepRowToDocument(row);
    expect(doc.title).toBe("The bell tolls");
    expect(doc.summary).toBe("The harbor bell rings at noon.");
    expect(doc.details).toBe("The ferryman knows whose funeral it is.");
    expect(doc.sortOrder).toBe(10);
    expect(doc.done).toBe(false);
    expect(doc.createdDate.toISOString()).toBe(row.created_at);
    expect(doc.updatedDate.toISOString()).toBe(row.updated_at);
  });

  it("turns a tick into only the done column", () => {
    expect(plotStepUpdateToColumns(row, { done: true })).toEqual({
      done: true,
    });
    expect(plotStepUpdateToColumns(row, { sortOrder: 3 })).toEqual({
      sort_order: 3,
    });
  });

  it("turns row changes into upserts and removes", () => {
    expect(
      plotStepPayloadToChange({ eventType: "UPDATE", new: row, old: row })
    ).toEqual({ kind: "upsert", row });
    expect(
      plotStepPayloadToChange({
        eventType: "DELETE",
        new: {},
        old: { id: row.id },
      })
    ).toEqual({ kind: "remove", key: row.id });
  });
});
