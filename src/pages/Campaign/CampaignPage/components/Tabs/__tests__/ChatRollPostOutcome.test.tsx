/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { PostWithId } from "api-calls/chat/listenToChannelPosts";
import { ROLL_RESULT, ROLL_TYPE, type Roll } from "types/DieRolls.type";

/**
 * A move roll's post shows the outcome its result matched (spec #1389, task
 * 1): the text under the roll card, folded on a phone behind a tap, and
 * nothing at all for a roll that names no move the ruleset still holds. The
 * moves here are invented content.
 */

const mobile = { isMobile: false };

const MOVE_ID = "move:fog/adventure/read_the_fog";

const move = {
  _id: MOVE_ID,
  type: "move",
  name: "Read the Fog",
  text: "When you read the fog, roll +wits.",
  roll_type: "action_roll",
  trigger: { text: "", conditions: [] },
  allow_momentum_burn: true,
  outcomes: {
    strong_hit: {
      _id: `${MOVE_ID}.strong_hit`,
      text: "You read the fog clean and true.",
    },
    weak_hit: {
      _id: `${MOVE_ID}.weak_hit`,
      text: "You read the fog, but it costs you.",
    },
    miss: { _id: `${MOVE_ID}.miss`, text: "The fog reads you instead." },
  },
};

const state = {
  auth: { uid: "player-1" },
  appState: { openDialog: vi.fn() },
  rules: {
    oracleMaps: { oracleRollableMap: {} },
    moveMaps: { moveMap: { [MOVE_ID]: move } as Record<string, unknown> },
  },
  campaigns: {
    currentCampaign: {
      characters: { characterMap: {} },
      currentCampaign: { gmIds: [] },
    },
  },
  worlds: { currentWorld: { currentWorldNPCs: { npcMap: {} } } },
  users: { userMap: {} },
  characters: { loadCharacterPortrait: vi.fn(), characterPortraitMap: {} },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));
vi.mock("hooks/useIsMobile", () => ({
  useIsMobile: () => mobile.isMobile,
}));
vi.mock("providers/SnackbarProvider", () => ({
  useSnackbar: () => ({ success: vi.fn(), error: vi.fn() }),
}));
vi.mock("api-calls/chat/burnPostMomentum", () => ({
  burnPostMomentum: () => Promise.resolve(),
}));

import { ChatRollPost } from "../ChatRollPost";

const theme = createTheme({
  palette: {
    darkGrey: { light: "#666", main: "#444", dark: "#222", contrastText: "#fff" },
  },
  fontFamilyTitle: "serif",
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function moveRoll(result: ROLL_RESULT, challenge: [number, number]): Roll {
  return {
    type: ROLL_TYPE.STAT,
    moveName: "Read the Fog",
    moveId: MOVE_ID,
    rollLabel: "Wits",
    action: 4,
    challenge1: challenge[0],
    challenge2: challenge[1],
    result,
    timestamp: new Date("2026-11-13T12:00:00.000Z"),
    characterId: null,
    uid: "player-1",
    gmsOnly: false,
  };
}

function postWithRoll(roll: Roll): PostWithId & { roll: Roll } {
  return {
    id: "post-1",
    channelId: "ic",
    authorId: "player-1",
    speakerCharacterId: null,
    speakerNpcId: null,
    text: "I read the fog.",
    imagePaths: [],
    roll,
    journeyPromptMoveId: null,
    gmsOnly: false,
    createdAt: "2026-11-13T12:00:00.000Z",
    editedAt: null,
    deletedAt: null,
  };
}

describe("a move roll's post shows the outcome it matched", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    mobile.isMobile = false;
    vi.clearAllMocks();
  });

  function rerender(roll: Roll) {
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChatRollPost post={postWithRoll(roll)} uid={"player-1"} />
        </ThemeProvider>
      );
    });
  }

  function render(roll: Roll): HTMLDivElement {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    rerender(roll);
    return container as HTMLDivElement;
  }

  function expandRoll(view: HTMLDivElement) {
    const oneLiner = view.querySelector(
      "button[aria-expanded]"
    ) as HTMLButtonElement | null;
    if (!oneLiner) {
      throw new Error("no roll one-liner");
    }
    act(() => {
      oneLiner.click();
    });
  }

  function textOf(view: HTMLDivElement): string {
    return view.textContent ?? "";
  }

  /** The outcome headings under the result; the card's own labels are not headings. */
  function outcomeHeadings(view: HTMLDivElement): string[] {
    return Array.from(view.querySelectorAll("h3")).map(
      (heading) => heading.textContent ?? ""
    );
  }

  it("shows the matched outcome's text under the result, and only that one", () => {
    const view = render(moveRoll(ROLL_RESULT.WEAK_HIT, [3, 8]));
    expandRoll(view);

    expect(textOf(view)).toContain("You read the fog, but it costs you.");
    expect(textOf(view)).not.toContain("You read the fog clean and true.");
    expect(textOf(view)).not.toContain("The fog reads you instead.");
  });

  it("names the outcome as the card names the result", () => {
    const view = render(moveRoll(ROLL_RESULT.HIT, [1, 2]));
    expandRoll(view);

    // The card names the result, and the outcome text names it again.
    expect(outcomeHeadings(view)).toEqual(["Strong Hit"]);
    expect(textOf(view)).toContain("You read the fog clean and true.");
  });

  it("follows the result when momentum is burned after posting", () => {
    const missed = moveRoll(ROLL_RESULT.MISS, [3, 5]);
    const view = render(missed);
    expandRoll(view);

    expect(outcomeHeadings(view)).toEqual(["Miss"]);
    expect(textOf(view)).toContain("The fog reads you instead.");

    // The burn rewrites the stored roll; the post arrives again live with
    // the new result and the momentum that was burned.
    rerender({
      ...(missed as Extract<Roll, { type: ROLL_TYPE.STAT }>),
      momentumBurned: 8,
      result: ROLL_RESULT.HIT,
    });

    expect(outcomeHeadings(view)).toEqual(["Strong Hit"]);
    expect(textOf(view)).toContain("You read the fog clean and true.");
    expect(textOf(view)).not.toContain("The fog reads you instead.");
  });

  it("folds the text on a phone until a tap unfolds it", () => {
    mobile.isMobile = true;
    const view = render(moveRoll(ROLL_RESULT.MISS, [3, 8]));
    expandRoll(view);

    const toggle = Array.from(view.querySelectorAll("button")).find(
      (button) => button.textContent === "Show miss text"
    ) as HTMLButtonElement | undefined;
    if (!toggle) {
      throw new Error("no fold toggle");
    }
    // Folded: the button says so, and the text sits in a hidden collapse.
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const fold = toggle.parentElement?.parentElement?.querySelector(
      ".MuiCollapse-root"
    );
    expect(fold?.className).toContain("MuiCollapse-hidden");

    act(() => {
      toggle.click();
    });

    expect(textOf(view)).toContain("The fog reads you instead.");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("Hide miss text");
    expect(fold?.className).not.toContain("MuiCollapse-hidden");
  });

  it("shows a progress move's matched outcome too", () => {
    const view = render({
      type: ROLL_TYPE.TRACK_PROGRESS,
      rollLabel: "Read the Fog",
      challenge1: 4,
      challenge2: 9,
      trackProgress: 6,
      result: ROLL_RESULT.WEAK_HIT,
      trackType: "",
      moveId: MOVE_ID,
      timestamp: new Date("2026-11-13T12:00:00.000Z"),
      characterId: null,
      uid: "player-1",
      gmsOnly: false,
    });
    expandRoll(view);

    expect(outcomeHeadings(view)).toEqual(["Weak Hit"]);
    expect(textOf(view)).toContain("You read the fog, but it costs you.");
  });

  it("shows nothing extra when the ruleset no longer holds the move", () => {
    state.rules.moveMaps.moveMap = {};
    const view = render(moveRoll(ROLL_RESULT.HIT, [1, 2]));
    expandRoll(view);

    // The card alone, with no outcome text under it.
    expect(outcomeHeadings(view)).toEqual([]);
    expect(textOf(view)).not.toContain("You read the fog clean and true.");

    state.rules.moveMaps.moveMap = { [MOVE_ID]: move };
  });

  it("shows nothing extra on a roll that names no move", () => {
    const view = render({
      type: ROLL_TYPE.CUSTOM_DICE,
      notation: "1d6",
      dieSides: 6,
      dieValues: [4],
      modifier: 0,
      total: 4,
      rollLabel: "1d6",
      timestamp: new Date("2026-11-13T12:00:00.000Z"),
      characterId: null,
      uid: "player-1",
      gmsOnly: false,
    });
    expandRoll(view);

    expect(textOf(view)).toContain("1d6");
    expect(textOf(view)).not.toContain("Strong Hit");
  });
});
