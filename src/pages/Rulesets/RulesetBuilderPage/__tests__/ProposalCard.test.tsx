/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { classic } from "@datasworn-community/ironsworn-classic";
import { dataswornPackageProblem } from "data/mountedRulesets";
import {
  applyChange,
  type RulesetChange,
  type RulesetContent,
} from "../../../../../supabase/functions/shared/rulesetChanges";
import { ProposalCard, type ProposalCardProps } from "../ProposalCard";
import { asRecord } from "../asRecord";

// Seam under test: the proposal card against the real change module and
// the browser's Datasworn validator. The fixture is the shipped
// Ironsworn package trimmed to one move, one oracle table, one asset,
// one stat and one condition meter, so every object the tests propose
// is schema-shaped by construction and the real validator decides what
// is appliable. What this catches: each change kind previews its add,
// edit (old and new) and remove; a result failing the Datasworn check
// and a server-marked invalid proposal both render as error cards with
// no Apply. What it misses: hosting in the conversation (#321).

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

type Rec = Record<string, unknown>;

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

interface LocatedObject {
  parentId: string;
  parentKey: string;
  key: string;
  object: Rec;
  node: Rec;
}

/** The first object matching `matches` in a section's top-level collections. */
function locate(
  section: Rec | undefined,
  matches: (object: Rec) => boolean,
): LocatedObject {
  for (const [parentKey, nodeValue] of Object.entries(section ?? {})) {
    const node = asRecord(nodeValue);
    const contents = asRecord(node?.contents);
    const parentId = textOf(node?._id);
    if (!node || !contents || !parentId) continue;
    for (const [key, entry] of Object.entries(contents)) {
      const object = asRecord(entry);
      if (object && matches(object)) {
        const trimmedNode = cloneValue(node);
        trimmedNode.contents = { [key]: cloneValue(object) };
        if ("collections" in trimmedNode) trimmedNode.collections = {};
        return {
          parentId,
          parentKey,
          key,
          object: cloneValue(object),
          node: trimmedNode,
        };
      }
    }
  }
  throw new Error("fixture object not found");
}

interface Fixture {
  content: RulesetContent;
  move: LocatedObject;
  oracle: LocatedObject;
  asset: LocatedObject;
  statKey: string;
  stat: Rec;
  meterKey: string;
  meter: Rec;
}

function fixture(): Fixture {
  const pkg = cloneValue(classic) as unknown as Rec;
  const move = locate(
    asRecord(pkg.moves),
    (object) => object.type === "move" && object.roll_type === "action_roll",
  );
  const oracle = locate(
    asRecord(pkg.oracles),
    (object) => object.type === "oracle_rollable",
  );
  const asset = locate(
    asRecord(pkg.assets),
    (object) => object.type === "asset",
  );
  const rules = asRecord(pkg.rules) ?? {};
  const stats = asRecord(rules.stats) ?? {};
  const statKey = Object.keys(stats)[0] as string;
  const meters = asRecord(rules.condition_meters) ?? {};
  const meterKey = Object.keys(meters)[0] as string;
  const content: RulesetContent = {
    ...pkg,
    moves: { [move.parentKey]: move.node },
    oracles: { [oracle.parentKey]: oracle.node },
    assets: { [asset.parentKey]: asset.node },
    rules: {
      stats: { [statKey]: cloneValue(stats[statKey]) },
      condition_meters: { [meterKey]: cloneValue(meters[meterKey]) },
      special_tracks: {},
      impacts: {},
      tags: {},
    },
  };
  return {
    content,
    move,
    oracle,
    asset,
    statKey,
    stat: cloneValue(stats[statKey]) as Rec,
    meterKey,
    meter: cloneValue(meters[meterKey]) as Rec,
  };
}

/** A copy of a Datasworn object under a new `_id` (the add cases). */
function reIded(object: Rec, suffix: string): Rec {
  const copy = cloneValue(object);
  const id = textOf(copy._id);
  if (id) copy._id = `${id}_${suffix}`;
  return copy;
}

describe("ProposalCard", () => {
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

  function buttonByText(view: HTMLDivElement, label: string) {
    const found = Array.from(view.querySelectorAll("button")).find(
      (entry) => entry.textContent?.trim() === label
    );
    if (!found) throw new Error(`no button labelled ${label}`);
    return found as HTMLButtonElement;
  }

  function click(view: HTMLDivElement, label: string) {
    act(() => {
      buttonByText(view, label).dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
  }

  function hasButton(view: HTMLDivElement, label: string) {
    return Array.from(view.querySelectorAll("button")).some(
      (entry) => entry.textContent?.trim() === label
    );
  }

  function rangeText(min: unknown, max: unknown): string {
    return min === max ? `${min}` : `${min} - ${max}`;
  }

  function firstRow(object: Rec): Rec {
    const rows = Array.isArray(object.rows) ? object.rows : [];
    return asRecord(rows[0]) ?? {};
  }

  function firstAbilityText(object: Rec): string | undefined {
    const abilities = Array.isArray(object.abilities)
      ? object.abilities
      : [];
    return abilities
      .map((ability) => textOf(asRecord(ability)?.text))
      .find((text) => text !== undefined);
  }

  it("builds its fixture from a package the real validator accepts", () => {
    expect(dataswornPackageProblem(fixture().content)).toBe("");
  });

  it("previews an added move with its trigger and outcomes, and offers Apply and Dismiss", () => {
    const f = fixture();
    const added = reIded(f.move.object, "added");
    added.name = "Added preview move";
    const onApply = vi.fn();
    const onDismiss = vi.fn();
    const view = renderCard({
      change: {
        kind: "move",
        operation: "add",
        targetId: String(added._id),
        parentId: f.move.parentId,
        object: added,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply,
      onDismiss,
    });

    expect(view.textContent).toContain("add");
    expect(view.textContent).toContain("Added preview move");
    expect(view.textContent).toContain(
      textOf(asRecord(added.trigger)?.text) as string
    );
    expect(view.textContent).toContain(
      textOf(asRecord(asRecord(added.outcomes)?.strong_hit)?.text) as string
    );

    click(view, "Apply");
    expect(onApply).toHaveBeenCalledTimes(1);
    click(view, "Dismiss");
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("previews an edited move with its old and new name, text and outcomes", () => {
    const f = fixture();
    const edited = cloneValue(f.move.object);
    edited.name = "Edited preview move";
    edited.text = "Edited move text.";
    const strong = asRecord(asRecord(edited.outcomes)?.strong_hit);
    if (strong) strong.text = "Edited strong hit.";
    const weak = asRecord(asRecord(edited.outcomes)?.weak_hit);
    if (weak) weak.text = "Edited weak hit.";
    const view = renderCard({
      change: {
        kind: "move",
        operation: "edit",
        targetId: String(f.move.object._id),
        parentId: f.move.parentId,
        object: edited,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("edit");
    expect(view.textContent).toContain(String(f.move.object.name));
    expect(view.textContent).toContain("Edited preview move");
    expect(view.textContent).toContain(String(f.move.object.text));
    expect(view.textContent).toContain("Edited move text.");
    expect(view.textContent).toContain(
      textOf(asRecord(asRecord(f.move.object.outcomes)?.strong_hit)?.text) ??
        ""
    );
    expect(view.textContent).toContain("Edited strong hit.");
    expect(view.textContent).toContain(
      textOf(asRecord(asRecord(f.move.object.outcomes)?.weak_hit)?.text) ?? ""
    );
    expect(view.textContent).toContain("Edited weak hit.");
    expect(view.textContent).toContain(
      textOf(asRecord(asRecord(f.move.object.outcomes)?.miss)?.text) ?? ""
    );
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews a removed move with the move it removes", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "move",
        operation: "remove",
        targetId: String(f.move.object._id),
        parentId: f.move.parentId,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("remove");
    expect(view.textContent).toContain(String(f.move.object.name));
    expect(view.textContent).toContain(
      textOf(asRecord(asRecord(f.move.object.outcomes)?.strong_hit)?.text) ??
        ""
    );
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an added oracle table with its dice and row ranges", () => {
    const f = fixture();
    const added = reIded(f.oracle.object, "added");
    added.name = "Added preview oracle";
    const view = renderCard({
      change: {
        kind: "oracle-table",
        operation: "add",
        targetId: String(added._id),
        parentId: f.oracle.parentId,
        object: added,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    const row = firstRow(added);
    const roll = asRecord(row.roll);

    expect(view.textContent).toContain("add");
    expect(view.textContent).toContain("Added preview oracle");
    expect(view.textContent).toContain(String(added.dice));
    expect(view.textContent).toContain(rangeText(roll?.min, roll?.max));
    expect(view.textContent).toContain(String(row.text));
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("prints an oracle row range with spaces, like every other oracle range", () => {
    const f = fixture();
    const added = reIded(f.oracle.object, "added");
    added.name = "Added preview oracle";
    const rows = Array.isArray(added.rows) ? added.rows : [];
    const firstRoll = asRecord(asRecord(rows[0])?.roll);
    if (firstRoll) {
      firstRoll.min = 1;
      firstRoll.max = 3;
    }
    // The fixture's next rows are the single faces 2 and 3; dropping
    // them leaves the table contiguous from 1 to 3 onward.
    rows.splice(1, 2);
    const view = renderCard({
      change: {
        kind: "oracle-table",
        operation: "add",
        targetId: String(added._id),
        parentId: f.oracle.parentId,
        object: added,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("1 - 3");
    expect(view.textContent).not.toContain("1–3");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an edited oracle table with its old and new rows", () => {
    const f = fixture();
    const edited = cloneValue(f.oracle.object);
    edited.name = "Edited preview oracle";
    firstRow(edited).text = "Edited row text.";
    const view = renderCard({
      change: {
        kind: "oracle-table",
        operation: "edit",
        targetId: String(f.oracle.object._id),
        parentId: f.oracle.parentId,
        object: edited,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("edit");
    expect(view.textContent).toContain(String(f.oracle.object.name));
    expect(view.textContent).toContain("Edited preview oracle");
    expect(view.textContent).toContain(String(firstRow(f.oracle.object).text));
    expect(view.textContent).toContain("Edited row text.");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews a removed oracle table with the table it removes", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "oracle-table",
        operation: "remove",
        targetId: String(f.oracle.object._id),
        parentId: f.oracle.parentId,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    const row = firstRow(f.oracle.object);
    const roll = asRecord(row.roll);

    expect(view.textContent).toContain("remove");
    expect(view.textContent).toContain(String(f.oracle.object.name));
    expect(view.textContent).toContain(rangeText(roll?.min, roll?.max));
    expect(view.textContent).toContain(String(row.text));
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an added asset with its abilities", () => {
    const f = fixture();
    const added = reIded(f.asset.object, "added");
    added.name = "Added preview asset";
    const view = renderCard({
      change: {
        kind: "asset",
        operation: "add",
        targetId: String(added._id),
        parentId: f.asset.parentId,
        object: added,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("add");
    expect(view.textContent).toContain("Added preview asset");
    const ability = firstAbilityText(added);
    if (ability) expect(view.textContent).toContain(ability);
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an edited asset with its old and new name and abilities", () => {
    const f = fixture();
    const edited = cloneValue(f.asset.object);
    edited.name = "Edited preview asset";
    const abilities = Array.isArray(edited.abilities)
      ? edited.abilities
      : [];
    const first = asRecord(abilities[0]);
    if (first) first.text = "Edited ability text.";
    const view = renderCard({
      change: {
        kind: "asset",
        operation: "edit",
        targetId: String(f.asset.object._id),
        parentId: f.asset.parentId,
        object: edited,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("edit");
    expect(view.textContent).toContain(String(f.asset.object.name));
    expect(view.textContent).toContain("Edited preview asset");
    const ability = firstAbilityText(f.asset.object);
    if (ability) expect(view.textContent).toContain(ability);
    if (first) expect(view.textContent).toContain("Edited ability text.");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews a removed asset with the asset it removes", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "asset",
        operation: "remove",
        targetId: String(f.asset.object._id),
        parentId: f.asset.parentId,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("remove");
    expect(view.textContent).toContain(String(f.asset.object.name));
    const ability = firstAbilityText(f.asset.object);
    if (ability) expect(view.textContent).toContain(ability);
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an added stat", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "stat",
        operation: "add",
        targetId: "grit",
        object: {
          ...cloneValue(f.stat),
          label: "Grit",
          description: "A proposed new stat.",
        },
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("add");
    expect(view.textContent).toContain("Grit");
    expect(view.textContent).toContain("A proposed new stat.");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an edited stat with its old and new label and description", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "stat",
        operation: "edit",
        targetId: f.statKey,
        object: {
          ...cloneValue(f.stat),
          label: "Edited stat",
          description: "Edited stat description.",
        },
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("edit");
    expect(view.textContent).toContain(String(f.stat.label));
    expect(view.textContent).toContain("Edited stat");
    expect(view.textContent).toContain(String(f.stat.description));
    expect(view.textContent).toContain("Edited stat description.");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews a removed stat with the stat it removes", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "stat",
        operation: "remove",
        targetId: f.statKey,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("remove");
    expect(view.textContent).toContain(String(f.stat.label));
    expect(view.textContent).toContain(String(f.stat.description));
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an added condition meter with its range", () => {
    const f = fixture();
    const added: Rec = {
      ...cloneValue(f.meter),
      label: "Nerve",
      description: "A proposed new meter.",
    };
    const view = renderCard({
      change: {
        kind: "meter",
        operation: "add",
        targetId: "nerve",
        object: added,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("add");
    expect(view.textContent).toContain("Nerve");
    expect(view.textContent).toContain("A proposed new meter.");
    expect(view.textContent).toContain(rangeText(added.min, added.max));
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an edited condition meter with its old and new label and description", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "meter",
        operation: "edit",
        targetId: f.meterKey,
        object: {
          ...cloneValue(f.meter),
          label: "Edited meter",
          description: "Edited meter description.",
        },
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("edit");
    expect(view.textContent).toContain(String(f.meter.label));
    expect(view.textContent).toContain("Edited meter");
    expect(view.textContent).toContain(String(f.meter.description));
    expect(view.textContent).toContain("Edited meter description.");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews a removed condition meter with the meter it removes", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "meter",
        operation: "remove",
        targetId: f.meterKey,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("remove");
    expect(view.textContent).toContain(String(f.meter.label));
    expect(view.textContent).toContain(String(f.meter.description));
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an added setting with its new value", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "setting",
        operation: "add",
        targetId: "actionTotalCap",
        value: 8,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("add");
    expect(view.textContent).toContain("actionTotalCap");
    expect(view.textContent).toContain("8");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews an edited setting with its old and new value", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "setting",
        operation: "edit",
        targetId: "actionTotalCap",
        value: 8,
      } satisfies RulesetChange,
      content: f.content,
      settings: { actionTotalCap: 12 },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("edit");
    expect(view.textContent).toContain("actionTotalCap");
    expect(view.textContent).toContain("12");
    expect(view.textContent).toContain("8");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("previews a removed setting with the value it removes", () => {
    const f = fixture();
    const view = renderCard({
      change: {
        kind: "setting",
        operation: "remove",
        targetId: "actionTotalCap",
      } satisfies RulesetChange,
      content: f.content,
      settings: { actionTotalCap: 12 },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("remove");
    expect(view.textContent).toContain("actionTotalCap");
    expect(view.textContent).toContain("12");
    expect(hasButton(view, "Apply")).toBe(true);
  });

  it("renders a proposal failing the Datasworn check as an error card with no Apply", () => {
    const f = fixture();
    // The base content is valid (the fixture check above); the fault is
    // in the proposed move, so only a check over the change's result
    // can refuse it: a move must have a name.
    const added = reIded(f.move.object, "added");
    delete added.name;
    const onDismiss = vi.fn();
    const view = renderCard({
      change: {
        kind: "move",
        operation: "add",
        targetId: String(added._id),
        parentId: f.move.parentId,
        object: added,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss,
    });

    expect(view.textContent).toContain(
      "should have required property 'name'"
    );
    expect(hasButton(view, "Apply")).toBe(false);
    click(view, "Dismiss");
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders a server-marked invalid proposal as an error card naming its problem, with no Apply", () => {
    const f = fixture();
    const view = renderCard({
      change: "not a change at all",
      content: f.content,
      settings: {},
      state: {
        status: "invalid",
        problem:
          "The server refused this proposal: the oracle table is missing its dice.",
      },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain(
      "The server refused this proposal: the oracle table is missing its dice."
    );
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(false);
  });

  it("shows a host refusal beside the computed refusal on a pending card that no longer applies", () => {
    const f = fixture();
    const added = reIded(f.move.object, "added");
    delete added.name;
    const view = renderCard({
      change: {
        kind: "move",
        operation: "add",
        targetId: String(added._id),
        parentId: f.move.parentId,
        object: added,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: {
        status: "pending",
        problem: "The builder request failed.",
      },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    // Both refusals are on the card: why the change no longer
    // applies, and why the host's latest attempt failed (#321).
    expect(view.textContent).toContain(
      "should have required property 'name'"
    );
    expect(view.textContent).toContain("The builder request failed.");
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("shows an applied move's preview and no buttons once the change is in", () => {
    const f = fixture();
    const added = reIded(f.move.object, "added");
    added.name = "Added preview move";
    const change = {
      kind: "move",
      operation: "add",
      targetId: String(added._id),
      parentId: f.move.parentId,
      object: added,
    } satisfies RulesetChange;
    const applied = applyChange({ content: f.content, settings: {} }, change, (c) =>
      dataswornPackageProblem(c)
    );
    if ("refused" in applied) throw new Error(applied.refused);
    const view = renderCard({
      change,
      content: applied.content,
      settings: {},
      state: { status: "applied" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("Applied");
    expect(view.textContent).toContain("Added preview move");
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(false);
  });

  it("shows a dismissed edit's old and new preview and no buttons", () => {
    const f = fixture();
    const edited = cloneValue(f.move.object);
    edited.name = "Edited preview move";
    const view = renderCard({
      change: {
        kind: "move",
        operation: "edit",
        targetId: String(f.move.object._id),
        parentId: f.move.parentId,
        object: edited,
      } satisfies RulesetChange,
      content: f.content,
      settings: {},
      state: { status: "dismissed" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("Dismissed");
    expect(view.textContent).toContain(String(f.move.object.name));
    expect(view.textContent).toContain("Edited preview move");
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(false);
  });
});
