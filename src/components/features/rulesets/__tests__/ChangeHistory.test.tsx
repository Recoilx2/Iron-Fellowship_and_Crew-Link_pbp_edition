/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { AppliedRulesetChange } from "api-calls/rulesets/listRulesetChanges";
import type { RulesetSnapshot } from "api-calls/rulesets/rulesetChangeModule";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the shared change history piece (#736). Its reads and
// the change module's undo are the boundary: the history lists the
// ruleset's recorded changes in words, newest first, offers Undo only on
// a change that can still be undone, and undoes through the ruleset
// change module, handing the new snapshot to its caller.

const listRulesetChanges = vi.hoisted(() => vi.fn());
const undoThroughModule = vi.hoisted(() => vi.fn());

vi.mock("api-calls/rulesets/listRulesetChanges", () => ({
  listRulesetChanges,
}));
vi.mock("api-calls/rulesets/rulesetChangeModule", () => ({
  undo: undoThroughModule,
}));

import { ChangeHistory } from "../ChangeHistory";

const theme = createTheme();

const snapshot: RulesetSnapshot = {
  content: { _id: "invented", moves: {} },
  settings: {},
  updatedAt: "2026-12-27T09:00:00.000Z",
};

function recorded(): AppliedRulesetChange[] {
  return [
    {
      id: "undo-1",
      change: {
        kind: "setting",
        operation: "edit",
        targetId: "actionTotalCap",
        value: 12,
      },
      before: 8,
      after: 12,
      undone: false,
      undoOf: "change-0",
      appliedBy: "me",
      createdAt: "2026-12-15T14:00:00.000Z",
    },
    {
      id: "change-3",
      change: {
        kind: "move",
        operation: "add",
        targetId: "move:invented/sea/read_the_tides",
        parentId: "move_category:invented/sea",
        object: { name: "Read the Tides" },
      },
      before: null,
      after: { name: "Read the Tides" },
      undone: false,
      undoOf: null,
      appliedBy: "me",
      createdAt: "2026-12-15T13:00:00.000Z",
    },
    {
      id: "change-2",
      change: {
        kind: "oracle-table",
        operation: "edit",
        targetId: "oracle_rollable:invented/sea/rumours",
        parentId: "oracle_collection:invented/sea",
        object: { name: "Harbour Rumours" },
      },
      before: { name: "Harbour Gossip" },
      after: { name: "Harbour Rumours" },
      undone: true,
      undoOf: null,
      appliedBy: "someone-else",
      createdAt: "2026-12-15T12:00:00.000Z",
    },
    {
      id: "change-1",
      change: {
        kind: "asset",
        operation: "remove",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
        index: 0,
      },
      before: { name: "Cat" },
      after: null,
      undone: false,
      undoOf: null,
      appliedBy: null,
      createdAt: "2026-12-15T11:00:00.000Z",
    },
  ];
}

describe("ChangeHistory (#736)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function renderHistory(
    overrides: {
      changes?: AppliedRulesetChange[];
      listError?: Error;
      snapshot?: RulesetSnapshot | null;
      onApplied?: (applied: RulesetSnapshot) => void;
      refreshSnapshot?: () => Promise<unknown>;
    } = {}
  ) {
    if (overrides.listError) {
      listRulesetChanges.mockRejectedValue(overrides.listError);
    } else {
      listRulesetChanges.mockResolvedValue(overrides.changes ?? recorded());
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChangeHistory
            rulesetId={"ruleset-1"}
            snapshot={
              overrides.snapshot === undefined ? snapshot : overrides.snapshot
            }
            currentUserId={"me"}
            onApplied={overrides.onApplied}
            refreshSnapshot={overrides.refreshSnapshot}
          />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  async function click(element: Element | null) {
    if (!element) throw new Error("nothing to click");
    act(() => {
      (element as HTMLElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const entries = (view: HTMLElement) =>
    Array.from(view.querySelectorAll<HTMLElement>("li"));

  it("shows each change in words, newest first, with who made it", async () => {
    const view = await renderHistory();
    const rows = entries(view).map((row) => row.textContent ?? "");

    expect(rows).toHaveLength(4);
    // Newest first, as read.
    expect(rows[0]).toContain("Changed the setting actionTotalCap");
    expect(rows[1]).toContain("Added the move Read the Tides");
    expect(rows[2]).toContain("Edited the oracle table Harbour Rumours");
    expect(rows[3]).toContain("Removed the asset Cat");
    // Who: the signed-in person is "You".
    expect(rows[1]).toContain("You");
    expect(rows[2]).toContain("Someone else");
    // When: the stored time shows as a date, never the raw string.
    expect(rows[1]).not.toContain("2026-12-15T13:00:00.000Z");
    expect(rows[1]).toContain("2026");
  });

  it("words a retire and a restore with the asset's name, never the raw setting (#762)", async () => {
    const hawkId = "asset:invented/companions/hawk";
    const view = await renderHistory({
      changes: [
        {
          id: "restore-1",
          change: {
            kind: "setting",
            operation: "edit",
            targetId: "retiredAssets",
            value: [],
          },
          before: [hawkId],
          after: [],
          undone: false,
          undoOf: null,
          appliedBy: "me",
          createdAt: "2026-12-15T15:00:00.000Z",
        },
        {
          id: "retire-1",
          change: {
            kind: "setting",
            operation: "add",
            targetId: "retiredAssets",
            value: [hawkId],
          },
          before: null,
          after: [hawkId],
          undone: false,
          undoOf: null,
          appliedBy: "me",
          createdAt: "2026-12-15T14:00:00.000Z",
        },
      ],
      snapshot: {
        content: {
          _id: "invented",
          assets: {
            companions: {
              contents: {
                hawk: { _id: hawkId, name: "Red Hawk" },
              },
            },
          },
        },
        settings: {},
        updatedAt: "2026-12-27T09:00:00.000Z",
      },
    });
    const rows = entries(view).map((row) => row.textContent ?? "");

    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("Restored the asset Red Hawk");
    expect(rows[1]).toContain("Retired the asset Red Hawk");
    for (const row of rows) {
      expect(row).not.toContain("retiredAssets");
      expect(row).not.toContain("setting");
    }
    // Undo names the asset too, not the raw setting.
    expect(
      Array.from(view.querySelectorAll<HTMLElement>("button")).map(
        (button) => button.getAttribute("aria-label")
      )
    ).toEqual(["Undo Red Hawk", "Undo Red Hawk"]);
  });

  it("words a change that both retires and restores, never the raw setting (#762)", async () => {
    const hawkId = "asset:invented/companions/hawk";
    const owlId = "asset:invented/companions/owl";
    const view = await renderHistory({
      changes: [
        {
          id: "swap-1",
          change: {
            kind: "setting",
            operation: "edit",
            targetId: "retiredAssets",
            value: [hawkId],
          },
          before: [owlId],
          after: [hawkId],
          undone: false,
          undoOf: null,
          appliedBy: "me",
          createdAt: "2026-12-15T16:00:00.000Z",
        },
      ],
      snapshot: {
        content: {
          _id: "invented",
          assets: {
            companions: {
              contents: {
                hawk: { _id: hawkId, name: "Red Hawk" },
                owl: { _id: owlId, name: "Grey Owl" },
              },
            },
          },
        },
        settings: {},
        updatedAt: "2026-12-27T09:00:00.000Z",
      },
    });
    const rows = entries(view).map((row) => row.textContent ?? "");

    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("Retired the asset Red Hawk");
    expect(rows[0]).toContain("restored the asset Grey Owl");
    expect(rows[0]).not.toContain("retiredAssets");
  });

  it("offers Undo only on a change that can still be undone", async () => {
    const view = await renderHistory();
    const rows = entries(view);

    // The undone change keeps its note and offers no Undo; an undo row
    // offers none either.
    expect(rows[2]?.textContent).toContain("Undone");
    expect(rows[2]?.querySelector("button")).toBeNull();
    expect(rows[0]?.querySelector("button")).toBeNull();
    expect(rows[0]?.textContent).toContain("undo");
    const undoButtons = Array.from(
      view.querySelectorAll<HTMLElement>("button")
    ).map((button) => button.getAttribute("aria-label"));
    expect(undoButtons).toEqual(["Undo Read the Tides", "Undo Cat"]);
  });

  it("offers no Undo when the page has no snapshot to undo against", async () => {
    const view = await renderHistory({ snapshot: null });

    expect(entries(view)).toHaveLength(4);
    expect(view.querySelectorAll("button")).toHaveLength(0);
  });

  it("undoes through the ruleset change module and hands the new snapshot to its caller", async () => {
    const onApplied = vi.fn();
    const refreshSnapshot = vi.fn().mockResolvedValue(null);
    const next = {
      content: { _id: "invented", moves: {} },
      settings: {},
      updatedAt: "2026-12-27T10:00:00.000Z",
    };
    undoThroughModule.mockResolvedValue({ snapshot: next, changeId: "undo-2" });

    const view = await renderHistory({ onApplied, refreshSnapshot });
    await click(view.querySelector('button[aria-label="Undo Read the Tides"]'));

    expect(undoThroughModule).toHaveBeenCalledTimes(1);
    const [calledSnapshot, calledRecorded, options] =
      undoThroughModule.mock.calls[0] ?? [];
    expect(calledSnapshot).toEqual(snapshot);
    expect(calledRecorded).toEqual(recorded()[1]);
    expect(options.rulesetId).toBe("ruleset-1");
    await options.refresh();
    expect(refreshSnapshot).toHaveBeenCalledTimes(1);
    expect(onApplied).toHaveBeenCalledWith(next);
  });

  it("shows a refusal on the change and tells its caller nothing", async () => {
    const onApplied = vi.fn();
    undoThroughModule.mockResolvedValue({
      refused: "The builder request failed. (ref: ABC123)",
    });

    const view = await renderHistory({ onApplied });
    await click(view.querySelector('button[aria-label="Undo Read the Tides"]'));

    expect(entries(view)[1]?.textContent).toContain("(ref: ABC123)");
    expect(onApplied).not.toHaveBeenCalled();
    expect(
      view.querySelector('button[aria-label="Undo Read the Tides"]')
    ).not.toBeNull();
  });

  it("says plainly when there are no changes yet, or the read failed", async () => {
    const empty = await renderHistory({ changes: [] });
    expect(empty.textContent).toContain("No changes applied yet.");

    act(() => root?.unmount());
    container?.remove();

    const failed = await renderHistory({ listError: new Error("boom") });
    expect(failed.textContent).toContain("Error loading applied changes.");
  });
});
