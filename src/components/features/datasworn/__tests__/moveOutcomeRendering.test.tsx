/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Datasworn } from "@datasworn-community/core";
import { classic } from "@datasworn-community/ironsworn-classic";

/**
 * The move view's outcome text (spec #1389, task 1): a move shows what its
 * strong hit, weak hit and miss mean, and a match text when its ruleset
 * writes one. The fixture is invented content; the last case reads a shipped
 * move, so a built-in ruleset's own outcome data is covered too.
 */

const state = {
  appState: { openDialog: vi.fn() },
  rules: { stats: {} as Record<string, { label: string }>, conditionMeters: {} },
  characters: {
    currentCharacter: {
      currentCharacter: undefined as { name: string } | undefined,
      updateCurrentCharacter: vi.fn(),
    },
  },
  campaigns: {
    currentCampaign: {
      currentCampaign: undefined as { conditionMeters?: Record<string, number> } | undefined,
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

import { MoveContent } from "../MoveContent";

/** An invented move, shaped as ruleset content stores it. */
function readTheFog(
  outcomes: Record<string, { _id: string; text: string }> | null,
): Datasworn.Move {
  return {
    _id: "move:fog/adventure/read_the_fog",
    type: "move",
    name: "Read the Fog",
    text: "When you read the fog, roll +wits.",
    roll_type: "action_roll",
    trigger: { text: "", conditions: [] },
    allow_momentum_burn: true,
    outcomes,
  } as unknown as Datasworn.Move;
}

const inventedOutcomes = {
  strong_hit: {
    _id: "move.outcome:fog/adventure/read_the_fog.strong_hit",
    text: "You read the fog clean and true.",
  },
  weak_hit: {
    _id: "move.outcome:fog/adventure/read_the_fog.weak_hit",
    text: "You read the fog, but it costs you.",
  },
  miss: {
    _id: "move.outcome:fog/adventure/read_the_fog.miss",
    text: "The fog reads you instead.",
  },
};

function renderMove(move: Datasworn.Move): string {
  return renderToStaticMarkup(<MoveContent move={move} />);
}

function countOf(html: string, text: string): number {
  return html.split(text).length - 1;
}

describe("a move view's outcome text", () => {
  it("shows the strong hit, weak hit and miss text, named and in order", () => {
    const html = renderMove(readTheFog(inventedOutcomes));

    expect(countOf(html, "You read the fog clean and true.")).toBe(1);
    expect(countOf(html, "You read the fog, but it costs you.")).toBe(1);
    expect(countOf(html, "The fog reads you instead.")).toBe(1);

    const strong = html.indexOf("Strong Hit");
    const weak = html.indexOf("Weak Hit");
    const miss = html.indexOf("Miss");
    expect(strong).toBeGreaterThan(-1);
    expect(strong).toBeLessThan(weak);
    expect(weak).toBeLessThan(miss);
  });

  it("shows a match text after the miss when the ruleset writes one", () => {
    const html = renderMove(
      readTheFog({
        ...inventedOutcomes,
        match: {
          _id: "move.outcome:fog/adventure/read_the_fog.match",
          text: "A match: the fog twists what you find.",
        },
      }),
    );

    expect(countOf(html, "A match: the fog twists what you find.")).toBe(1);
    expect(html.indexOf("Miss")).toBeLessThan(html.indexOf("Match"));
  });

  it("shows nothing for a move that rolls nothing", () => {
    const html = renderMove(readTheFog(null));

    expect(html).not.toContain("Strong Hit");
    expect(html).not.toContain("Weak Hit");
  });

  it("shows nothing for a hand-written move whose outcome texts are still empty", () => {
    const html = renderMove(
      readTheFog({
        strong_hit: { _id: "move.outcome:x.strong_hit", text: "" },
        weak_hit: { _id: "move.outcome:x.weak_hit", text: "" },
        miss: { _id: "move.outcome:x.miss", text: "" },
      }),
    );

    expect(html).not.toContain("Strong Hit");
  });

  it("shows a shipped move's own outcome text, from a built-in ruleset", () => {
    const faceDanger = classic.moves.adventure.contents
      .face_danger as Datasworn.Move;
    const html = renderMove(faceDanger);

    expect(html).toContain("Strong Hit");
    expect(html).toContain("Weak Hit");
    expect(html).toContain("Miss");
    expect(html).toContain("you are successful. Take +1 momentum.");
  });
});
