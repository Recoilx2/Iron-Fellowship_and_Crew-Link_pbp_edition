/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listPlaysetThreats = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("api-calls/playsets/listPlaysetThreats", () => ({
  listPlaysetThreats,
}));
vi.mock("api-calls/playsets/deletePlaysetThreat", () => ({
  deletePlaysetThreat: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => confirm,
}));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => (
    <div>{props.markdown}</div>
  ),
}));
// The track's tick art arrives as `?react` SVG imports, which only the
// browser build resolves; jsdom gets a stand-in per tick so the boxes
// and their speaking text are what the test reads.
vi.mock("components/features/ProgressTrack/assets", () => ({
  Tick1: () => <svg />,
  Tick2: () => <svg />,
  Tick3: () => <svg />,
  Tick4: () => <svg />,
}));

import { PlaysetThreats } from "../PlaysetThreats";
import { HidePlaysetItemHeaderActionsContext } from "../PlaysetItemSection";
import type { PlaysetThreatView } from "api-calls/playsets/listPlaysetThreats";

// Seam under test: the adventure page's Threats section (#840) as the
// creator sees it -- every threat in the adventure's order with its
// name, its rank chip, its status chip, its starting menace on the
// ten-box track and its goal, Add threat opening the one threat form,
// and Edit opening it filled with that threat's fields. What this
// misses: the database writing a threat (the save function's live
// test) and the form's own fields (its unit test).

const theme = createTheme();

function threatView(overrides: {
  id: string;
  name: string;
  rank: string;
  menaceTicks: number;
  sharedWithPlayers: boolean;
  goal?: string;
  whenFull?: string;
}): PlaysetThreatView {
  return {
    threat: {
      id: overrides.id,
      playset_id: "playset-1",
      name: overrides.name,
      rank: overrides.rank,
      menace_ticks: overrides.menaceTicks,
      description: `${overrides.name} description`,
      picture_ids: [],
      shared_with_players: overrides.sharedWithPlayers,
      sort_order: 0,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
    },
    gmDetails: overrides.goal
      ? {
          threat_id: overrides.id,
          goal: overrides.goal,
          when_full: overrides.whenFull ?? null,
          notes: null,
          updated_at: "2027-01-01T00:00:00.000Z",
        }
      : undefined,
  };
}

describe("PlaysetThreats (#840)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    listPlaysetThreats.mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  /** The page-wide view of the section: the card in it, the form in a portal on the body. */
  function rowButton(view: HTMLElement, text: string): HTMLElement | undefined {
    return [...view.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === text
    );
  }

  /** The form's field with this label, whatever kind of control it is. */
  function fieldValue(view: HTMLElement, label: string): string {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((entry) => entry.textContent === label);
    const field = match?.htmlFor
      ? view.querySelector<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >(`[id='${match.htmlFor}']`)
      : null;
    if (!field) throw new Error(`field "${label}" not found`);
    return field.value;
  }

  async function renderSection(panelHidesAddButtons = false) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <HidePlaysetItemHeaderActionsContext.Provider
            value={panelHidesAddButtons}
          >
            <PlaysetThreats playsetId={"playset-1"} />
          </HidePlaysetItemHeaderActionsContext.Provider>
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // The card headings live in the container; the form opens in the
    // shared frame's dialog, a portal on the body.
    return document.body;
  }

  it("lists each threat in order with its rank, its status, its starting menace on the track and its goal", async () => {
    listPlaysetThreats.mockResolvedValue([
      threatView({
        id: "threat-1",
        name: "The Drowned Choir",
        rank: "formidable",
        menaceTicks: 4,
        sharedWithPlayers: false,
        goal: "Ring the bell at the spring tide",
        whenFull: "The sea takes the high town too.",
      }),
      threatView({
        id: "threat-2",
        name: "Orrin's debt",
        rank: "dangerous",
        menaceTicks: 40,
        sharedWithPlayers: true,
      }),
    ]);

    const view = await renderSection();

    const headings = [...view.querySelectorAll("h3")].map((heading) =>
      heading.textContent?.trim()
    );
    expect(headings).toEqual(["The Drowned Choir", "Orrin's debt"]);
    expect(view.textContent).toContain("Formidable");
    expect(view.textContent).toContain("Hidden until revealed");
    expect(view.textContent).toContain("Revealed when a campaign starts");
    expect(view.textContent).toContain("Menace starts at 1 box.");
    expect(view.textContent).toContain("Menace starts at 10 boxes.");
    expect(view.textContent).toContain("Ring the bell at the spring tide");
    expect(view.textContent).toContain("The sea takes the high town too.");

    // The menace shows on the app's ten-box track: the first threat
    // has one box filled, the second all ten.
    const tracks = [...view.querySelectorAll("[role='progressbar']")];
    expect(tracks).toHaveLength(2);
    expect(tracks[0].getAttribute("aria-label")).toBe(
      "The Drowned Choir menace"
    );
    expect(tracks[0].getAttribute("aria-valuenow")).toBe("4");
    expect(tracks[0].getAttribute("aria-valuetext")).toBe(
      "1 of 10 boxes filled"
    );
    expect(tracks[1].getAttribute("aria-valuenow")).toBe("40");
    expect(tracks[1].getAttribute("aria-valuetext")).toBe(
      "10 of 10 boxes filled"
    );
  });

  it("opens the one threat form on Add threat, and filled in on Edit", async () => {
    listPlaysetThreats.mockResolvedValue([
      threatView({
        id: "threat-1",
        name: "The Drowned Choir",
        rank: "formidable",
        menaceTicks: 4,
        sharedWithPlayers: false,
        goal: "Ring the bell at the spring tide",
      }),
    ]);
    const view = await renderSection();

    act(() => {
      rowButton(view, "Add threat")?.click();
    });
    expect(view.textContent).toContain("Add threat");
    expect(fieldValue(view, "Name")).toBe("");
    expect(fieldValue(view, "Rank")).toBe("dangerous");

    // Closing the add form, then editing one opens it filled in.
    act(() => {
      rowButton(view, "Cancel")?.click();
    });
    expect(view.querySelector("label")).toBeNull();

    act(() => {
      [...view.querySelectorAll("button")]
        .find(
          (button) =>
            button.getAttribute("aria-label") === "Edit The Drowned Choir"
        )
        ?.click();
    });
    expect(fieldValue(view, "Name")).toBe("The Drowned Choir");
    expect(fieldValue(view, "Rank")).toBe("formidable");
    expect(fieldValue(view, "Goal")).toBe("Ring the bell at the spring tide");
    expect(fieldValue(view, "Starting menace")).toBe("1");
  });

  it("asks before deleting a threat", async () => {
    listPlaysetThreats.mockResolvedValue([
      threatView({
        id: "threat-1",
        name: "The Drowned Choir",
        rank: "formidable",
        menaceTicks: 0,
        sharedWithPlayers: false,
      }),
    ]);
    const view = await renderSection();

    const deleteButton = [...view.querySelectorAll("button")].find(
      (button) =>
        button.getAttribute("aria-label") === "Delete threat The Drowned Choir"
    );
    expect(deleteButton).toBeDefined();
    act(() => {
      deleteButton!.click();
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: expect.stringMatching(/delete/i),
    });
  });

  // The empty adventure's panel (#748) offers no threat, so this
  // section keeps its own Add threat while the panel hides the other
  // sections' Add buttons: without it a brand-new adventure could
  // never gain its first threat (the browser spec caught that).
  it("keeps Add threat when the empty adventure's panel hides the sections' Add buttons", async () => {
    const view = await renderSection(true);

    expect(view.textContent).toContain("No threats yet.");
    const addThreat = rowButton(view, "Add threat");
    expect(addThreat).toBeDefined();
    act(() => {
      addThreat!.click();
    });
    expect(fieldValue(view, "Name")).toBe("");
  });
});
