/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { classic } from "@datasworn-community/ironsworn-classic";
import type {
  RulesetChange,
  RulesetContent,
} from "../../../../../supabase/functions/shared/rulesetChanges";
import { ProposalCard, type ProposalCardProps } from "../ProposalCard";
import { asRecord } from "../asRecord";
import type { RulesetUsage } from "api-calls/rulesets/getRulesetUsage";

// Seam under test: a pending remove proposal card reads where the item
// is used through the faked usage call and words it on the card before
// Apply -- holders and the retire for a held asset, campaigns and
// characters for a move or oracle table, nothing for an add, a
// "checking" line with no Apply while the read is in flight, and the
// generic failure with its ref (Apply still offered) when it fails.
// What it misses: hosting in the conversation and the real database
// (covered by the browser spec and the usage function's own tests).

const getRulesetUsage = vi.hoisted(() => vi.fn());

vi.mock("api-calls/rulesets/getRulesetUsage", () => ({ getRulesetUsage }));

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

type Rec = Record<string, unknown>;

const HAWK_ID = "asset:classic/companion/hawk";

function cloneClassic(): Rec {
  return JSON.parse(JSON.stringify(classic)) as Rec;
}

/** The parent id and object of the first entry matching `matches`. */
function locateProposalObject(
  rootValue: unknown,
  matches: (object: Rec) => boolean
): { parentId: string; object: Rec } {
  const walk = (value: unknown): { parentId: string; object: Rec } | null => {
    const record = asRecord(value);
    if (!record) return null;
    const contents = asRecord(record.contents);
    const parentId = record._id;
    if (contents && typeof parentId === "string") {
      for (const entry of Object.values(contents)) {
        const object = asRecord(entry);
        if (object && matches(object)) {
          return { parentId, object: JSON.parse(JSON.stringify(object)) as Rec };
        }
      }
    }
    for (const child of Object.values(record)) {
      const hit = walk(child);
      if (hit) return hit;
    }
    return null;
  };
  const hit = walk(rootValue);
  if (!hit) throw new Error("fixture object not found");
  return hit;
}

function usageFixture(overrides: Partial<RulesetUsage> = {}): RulesetUsage {
  const none = { named: [], others: 0 };
  return {
    campaigns: none,
    characters: none,
    asset: null,
    ...overrides,
  };
}

describe("ProposalCard remove usage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderCard(props: ProposalCardProps) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ProposalCard {...props} />
        </ThemeProvider>
      );
    });
    return container;
  }

  async function flushUsageRead() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function buttonByText(view: HTMLDivElement, label: string) {
    return Array.from(view.querySelectorAll("button")).find(
      (entry) => entry.textContent?.trim() === label
    ) as HTMLButtonElement | undefined;
  }

  it("names the holder of a removed asset and says it will be retired", async () => {
    const content = cloneClassic() as unknown as RulesetContent;
    const hawk = locateProposalObject(content, (object) => object._id === HAWK_ID);
    getRulesetUsage.mockResolvedValue(
      usageFixture({
        asset: {
          campaigns: { named: [], others: 0 },
          characters: {
            named: [{ id: "character-1", name: "Mara", campaignId: null }],
            others: 0,
          },
        },
      })
    );
    const view = renderCard({
      change: {
        kind: "asset",
        operation: "remove",
        targetId: HAWK_ID,
        parentId: hawk.parentId,
      } satisfies RulesetChange,
      content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      rulesetId: "ruleset-1",
    });

    await flushUsageRead();

    expect(getRulesetUsage).toHaveBeenCalledExactlyOnceWith({
      rulesetId: "ruleset-1",
      assetId: HAWK_ID,
    });
    expect(view.textContent).toContain("Mara holds Hawk.");
    expect(view.textContent).toContain("Mara keeps Hawk; no one else can pick it.");
    expect(view.textContent).toContain("retires Hawk");
    const apply = buttonByText(view, "Apply");
    expect(apply).toBeDefined();
    expect(apply?.disabled).toBe(false);
  });

  it("names the campaigns and characters on the ruleset for a removed move", async () => {
    const content = cloneClassic() as unknown as RulesetContent;
    const move = locateProposalObject(
      content,
      (object) => object.type === "move" && object.roll_type === "action_roll"
    );
    getRulesetUsage.mockResolvedValue(
      usageFixture({
        campaigns: {
          named: [{ id: "campaign-1", name: "Saltmere sessions" }],
          others: 0,
        },
        characters: {
          named: [{ id: "character-1", name: "Mara", campaignId: "campaign-1" }],
          others: 0,
        },
      })
    );
    const view = renderCard({
      change: {
        kind: "move",
        operation: "remove",
        targetId: String(move.object._id),
        parentId: move.parentId,
      } satisfies RulesetChange,
      content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      rulesetId: "ruleset-1",
    });

    await flushUsageRead();

    expect(getRulesetUsage).toHaveBeenCalledExactlyOnceWith({
      rulesetId: "ruleset-1",
    });
    expect(view.textContent).toContain("Saltmere sessions uses this ruleset.");
    expect(view.textContent).toContain("Mara also uses it.");
    expect(view.textContent).toContain(
      `${String(move.object.name)} leaves their games.`
    );
    expect(buttonByText(view, "Apply")?.disabled).toBe(false);
  });

  it("names the campaigns on the ruleset for a removed oracle table", async () => {
    const content = cloneClassic() as unknown as RulesetContent;
    const oracle = locateProposalObject(
      content,
      (object) => object.type === "oracle_rollable"
    );
    getRulesetUsage.mockResolvedValue(
      usageFixture({
        campaigns: {
          named: [{ id: "campaign-1", name: "Saltmere sessions" }],
          others: 0,
        },
      })
    );
    const view = renderCard({
      change: {
        kind: "oracle-table",
        operation: "remove",
        targetId: String(oracle.object._id),
        parentId: oracle.parentId,
      } satisfies RulesetChange,
      content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      rulesetId: "ruleset-1",
    });

    await flushUsageRead();

    expect(view.textContent).toContain("Saltmere sessions uses this ruleset.");
    expect(view.textContent).toContain(
      `${String(oracle.object.name)} leaves their games.`
    );
  });

  it("shows no usage list and reads no usage for an added asset", async () => {
    const content = cloneClassic() as unknown as RulesetContent;
    const hawk = locateProposalObject(content, (object) => object._id === HAWK_ID);
    const added = JSON.parse(JSON.stringify(hawk.object)) as Rec;
    added._id = `${HAWK_ID}_added`;
    added.name = "Added hawk";
    getRulesetUsage.mockResolvedValue(
      usageFixture({
        asset: {
          campaigns: { named: [], others: 0 },
          characters: {
            named: [{ id: "character-1", name: "Mara", campaignId: null }],
            others: 0,
          },
        },
      })
    );
    const view = renderCard({
      change: {
        kind: "asset",
        operation: "add",
        targetId: String(added._id),
        parentId: hawk.parentId,
        object: added,
      } satisfies RulesetChange,
      content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      rulesetId: "ruleset-1",
    });

    await flushUsageRead();

    expect(getRulesetUsage).not.toHaveBeenCalled();
    expect(view.textContent).not.toContain("Mara holds");
    expect(view.textContent).not.toContain("keeps");
    expect(buttonByText(view, "Apply")?.disabled).toBe(false);
  });

  it("says the usage read is in flight and holds Apply on a remove move", async () => {
    const content = cloneClassic() as unknown as RulesetContent;
    const move = locateProposalObject(
      content,
      (object) => object.type === "move" && object.roll_type === "action_roll"
    );
    getRulesetUsage.mockImplementation(() => new Promise(() => {}));
    const view = renderCard({
      change: {
        kind: "move",
        operation: "remove",
        targetId: String(move.object._id),
        parentId: move.parentId,
      } satisfies RulesetChange,
      content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      rulesetId: "ruleset-1",
    });

    expect(view.textContent).toContain("Checking where this is used");
    expect(buttonByText(view, "Apply")).toBeUndefined();
  });

  it("shows the generic failure with a ref when the usage read fails, and keeps Apply enabled", async () => {
    const content = cloneClassic() as unknown as RulesetContent;
    const hawk = locateProposalObject(content, (object) => object._id === HAWK_ID);
    getRulesetUsage.mockRejectedValue(new Error("secret database detail"));
    const view = renderCard({
      change: {
        kind: "asset",
        operation: "remove",
        targetId: HAWK_ID,
        parentId: hawk.parentId,
      } satisfies RulesetChange,
      content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      rulesetId: "ruleset-1",
    });

    await flushUsageRead();

    expect(view.textContent).toContain("The builder request failed.");
    expect(view.textContent).toMatch(/\(ref: [^)]+\)/);
    expect(view.textContent).not.toContain("secret database detail");
    const apply = buttonByText(view, "Apply");
    expect(apply).toBeDefined();
    expect(apply?.disabled).toBe(false);
  });
});
