/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { AppliedRulesetChange } from "api-calls/rulesets/listRulesetChanges";
import type {
  RulesetContent,
  RulesetSettings,
} from "../../../../../supabase/functions/shared/rulesetChanges";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listRulesetChanges = vi.hoisted(() => vi.fn());
const undoRulesetChange = vi.hoisted(() => vi.fn());

// The recorded-changes reads and the undo call are the boundary this
// suite mocks; the listing and the undo wiring stay real.
vi.mock("api-calls/rulesets/listRulesetChanges", () => ({
  listRulesetChanges,
}));
vi.mock("api-calls/rulesets/undoRulesetChange", () => ({
  undoRulesetChange,
}));

import { BuilderRulesetViewArea } from "../BuilderRulesetViewArea";

const theme = createTheme();

function fixtureContent(): RulesetContent {
  return {
    _id: "invented",
    rules: {
      stats: {
        edge: { label: "Edge", description: "Quickness." },
      },
      condition_meters: {
        health: { label: "Health", min: 0, max: 5 },
      },
    },
    moves: {
      combat: {
        _id: "move_category:invented/combat",
        type: "move_category",
        name: "Combat",
        contents: {
          strike: {
            _id: "move:invented/combat/strike",
            type: "move",
            name: "Strike",
          },
        },
        collections: {
          advanced: {
            _id: "move_category:invented/combat/advanced",
            type: "move_category",
            name: "Advanced",
            contents: {
              feint: {
                _id: "move:invented/combat/advanced/feint",
                type: "move",
                name: "Feint",
              },
            },
            collections: {},
          },
        },
      },
    },
    oracles: {
      action: {
        _id: "oracle_collection:invented/action",
        type: "oracle_collection",
        name: "Action",
        contents: {
          explore: {
            _id: "oracle_rollable:invented/action/explore",
            type: "oracle_rollable",
            name: "Explore an action",
          },
        },
        collections: {},
      },
    },
    assets: {
      companions: {
        _id: "asset_collection:invented/companions",
        type: "asset_collection",
        name: "Companions",
        contents: {
          cat: {
            _id: "asset:invented/companions/cat",
            type: "asset",
            name: "Cat",
          },
        },
        collections: {},
      },
    },
  };
}

const fixtureSettings: RulesetSettings = {
  actionTotalCap: 8,
  progressTracks: ["Oath", "Trail"],
};

function recordedChanges(): AppliedRulesetChange[] {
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
      createdAt: "2026-12-15T14:00:00.000Z",
    },
    {
      id: "change-2",
      change: {
        kind: "move",
        operation: "add",
        targetId: "move:invented/combat/advanced/sneak",
        parentId: "move_category:invented/combat/advanced",
        object: {
          _id: "move:invented/combat/advanced/sneak",
          type: "move",
          name: "Sneak",
        },
      },
      before: null,
      after: {
        _id: "move:invented/combat/advanced/sneak",
        type: "move",
        name: "Sneak",
      },
      undone: false,
      undoOf: null,
      createdAt: "2026-12-15T13:00:00.000Z",
    },
    {
      id: "change-1",
      change: {
        kind: "asset",
        operation: "edit",
        targetId: "asset:invented/companions/cat",
        parentId: "asset_collection:invented/companions",
        object: {
          _id: "asset:invented/companions/cat",
          type: "asset",
          name: "Cat (old)",
        },
      },
      before: {
        _id: "asset:invented/companions/cat",
        type: "asset",
        name: "Cat",
      },
      after: {
        _id: "asset:invented/companions/cat",
        type: "asset",
        name: "Cat (old)",
      },
      undone: true,
      undoOf: null,
      createdAt: "2026-12-15T12:00:00.000Z",
    },
  ];
}

describe("BuilderRulesetViewArea (#322)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function renderView(
    overrides: {
      content?: RulesetContent;
      settings?: RulesetSettings;
      onRulesetApplied?: (applied: {
        content: RulesetContent;
        settings: RulesetSettings;
        updatedAt: string;
      }) => void;
      changes?: AppliedRulesetChange[];
      listError?: Error;
      refreshRulesetSnapshot?: () => Promise<{
        content: RulesetContent;
        settings: RulesetSettings;
        updatedAt: string;
      } | null>;
    } = {}
  ) {
    if (overrides.listError) {
      listRulesetChanges.mockRejectedValue(overrides.listError);
    } else {
      listRulesetChanges.mockResolvedValue(
        overrides.changes ?? recordedChanges()
      );
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <BuilderRulesetViewArea
            rulesetName={"Copy of Starforged"}
            rulesetId={"ruleset-1"}
            content={overrides.content ?? fixtureContent()}
            settings={overrides.settings ?? fixtureSettings}
            updatedAt={"2026-12-15T12:00:00.000Z"}
            onRulesetApplied={overrides.onRulesetApplied}
            refreshRulesetSnapshot={overrides.refreshRulesetSnapshot}
          />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  function sectionByLabel(view: HTMLElement, label: string): HTMLElement {
    const section = view.querySelector<HTMLElement>(
      `section[aria-label="${label}"]`
    );
    if (!section) throw new Error(`no section labelled ${label}`);
    return section;
  }

  function buttonByLabel(view: HTMLElement, label: string): HTMLElement {
    const button = view.querySelector<HTMLElement>(
      `button[aria-label="${label}"]`
    );
    if (!button) throw new Error(`no button labelled ${label}`);
    return button;
  }

  it("lists each content kind and the settings as the ruleset stands", async () => {
    const view = await renderView();

    expect(view.textContent).toContain("Copy of Starforged");
    expect(view.textContent).toContain("Moves");
    expect(view.textContent).toContain("Strike");
    expect(view.textContent).toContain("Feint");
    expect(view.textContent).toContain("Oracle tables");
    expect(view.textContent).toContain("Explore an action");
    expect(view.textContent).toContain("Assets");
    expect(view.textContent).toContain("Cat");
    expect(view.textContent).toContain("Stats");
    expect(view.textContent).toContain("Edge");
    expect(view.textContent).toContain("Condition meters");
    expect(view.textContent).toContain("Health");
    expect(view.textContent).toContain("Settings");
    expect(view.textContent).toContain("actionTotalCap");
    expect(view.textContent).toContain("8");
    expect(view.textContent).toContain("progressTracks");
    expect(view.textContent).toContain("Oath");
  });

  it("lists the effective settings, defaults included, when no values are stored", async () => {
    const view = await renderView({ settings: {} });

    // A copy stores only the settings that differ; the rest stand at
    // their registered defaults, and the view shows them as they stand.
    expect(view.textContent).toContain("actionTotalCap: 10");
    expect(view.textContent).toContain("momentumBurn");
    expect(view.textContent).toContain("progressTracks");
    expect(view.textContent).toContain("Journey");
    expect(view.textContent).toContain("oracleThresholds");
  });

  it("lists the applied changes newest first, with Undo only on a live change and an undone note on an undone one", async () => {
    const view = await renderView();
    const changes = sectionByLabel(view, "Applied changes");
    const text = changes.textContent ?? "";

    // Newest first, as listed: the setting undo row, then the added
    // move, then the undone asset edit.
    expect(text.indexOf("actionTotalCap")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Sneak")).toBeGreaterThan(text.indexOf("actionTotalCap"));
    expect(text.indexOf("Cat (old)")).toBeGreaterThan(text.indexOf("Sneak"));
    // The undone change stays applied with its undone note, and its
    // card offers no Undo; the undo row offers none either.
    expect(text).toContain("Undone");
    expect(text).toContain("undo");
    const undoButtons = changes.querySelectorAll('button[aria-label^="Undo "]');
    expect(undoButtons).toHaveLength(1);
    expect(undoButtons[0]?.getAttribute("aria-label")).toBe("Undo Sneak");
  });

  it("undoes a listed change through the undo call and hands the new snapshot to the page", async () => {
    const content = fixtureContent();
    const onRulesetApplied = vi.fn();
    const undoneContent: RulesetContent = { _id: "invented", moves: {} };
    undoRulesetChange.mockResolvedValue({
      content: undoneContent,
      settings: fixtureSettings,
      updatedAt: "2026-12-15T15:00:00.000Z",
      changeId: "undo-2",
    });

    const view = await renderView({ content, onRulesetApplied });
    act(() => {
      buttonByLabel(view, "Undo Sneak").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(undoRulesetChange).toHaveBeenCalledTimes(1);
    expect(undoRulesetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        rulesetId: "ruleset-1",
        content,
        settings: fixtureSettings,
        expectedUpdatedAt: "2026-12-15T12:00:00.000Z",
        recorded: recordedChanges()[1],
        validate: expect.any(Function),
      })
    );
    expect(onRulesetApplied).toHaveBeenCalledWith({
      content: undoneContent,
      settings: fixtureSettings,
      updatedAt: "2026-12-15T15:00:00.000Z",
    });
  });

  it("shows the refusal on the change when undo is refused, and saves nothing", async () => {
    const onRulesetApplied = vi.fn();
    // The change module's refusal arrives as a plain Error (thrown by
    // undoRulesetChange), not as the database's plain-object refusal:
    // per #592 only the curated database text is kept verbatim, and any
    // other failure shows the fixed failure text with a reference.
    undoRulesetChange.mockRejectedValue(
      new Error(
        "move move:invented/combat/advanced/sneak has changed since this change was applied"
      )
    );

    const view = await renderView({ onRulesetApplied });
    act(() => {
      buttonByLabel(view, "Undo Sneak").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const changes = sectionByLabel(view, "Applied changes");
    expect(changes.textContent).toMatch(
      /The builder request failed\. \(ref: [A-Z0-9]{6}\)/
    );
    expect(changes.textContent).not.toContain("has changed since");
    expect(onRulesetApplied).not.toHaveBeenCalled();
    expect(buttonByLabel(view, "Undo Sneak")).toBeTruthy();
  });

  it("refreshes the snapshot after a stale refusal so a retry does not resend the stale timestamp", async () => {
    const onRulesetApplied = vi.fn();
    const refreshRulesetSnapshot = vi.fn().mockResolvedValue({
      content: fixtureContent(),
      settings: fixtureSettings,
      updatedAt: "2026-12-15T16:00:00.000Z",
    });
    undoRulesetChange.mockRejectedValue({
      message: "the ruleset changed; try again",
      code: "P0001",
    });

    const view = await renderView({
      onRulesetApplied,
      refreshRulesetSnapshot,
    });
    act(() => {
      buttonByLabel(view, "Undo Sneak").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(refreshRulesetSnapshot).toHaveBeenCalledTimes(1);
    const changes = sectionByLabel(view, "Applied changes");
    expect(changes.textContent).toContain("the ruleset changed; try again");
    expect(onRulesetApplied).not.toHaveBeenCalled();
    expect(buttonByLabel(view, "Undo Sneak")).toBeTruthy();
  });

  it("shows an error for the history read and still lists the ruleset as it stands", async () => {
    const view = await renderView({ listError: new Error("boom") });

    expect(view.textContent).toContain("Error loading applied changes.");
    expect(view.textContent).toContain("Strike");
  });

  it("says no changes are applied yet when the history is empty", async () => {
    const view = await renderView({ changes: [] });
    const changes = sectionByLabel(view, "Applied changes");

    expect(changes.textContent).toContain("No changes applied yet.");
    expect(view.textContent).toContain("Strike");
  });
});
