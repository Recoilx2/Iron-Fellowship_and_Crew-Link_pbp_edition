/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PlaysetProposalEditForm } from "../PlaysetProposalEditForm";
import { npcProposalOf } from "../../PlaysetPage/npcProposalOf";
import type { PlaysetNPCView } from "api-calls/playsets/_getRef";
import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import type {
  PlaysetNPCRank,
  PlaysetProposal,
} from "../../../../../supabase/functions/shared/playsetProposals";

// Seam under test: the proposal edit form's hand mode (#743) at its
// public boundary -- the one NPC form used both for a builder
// proposal before Apply and for an NPC made by hand on the adventure
// page. In hand mode the form shows the rank select and the
// "Revealed when a campaign starts" switch (off for a new NPC), saves through
// the adventure item save call under an id it picked when it opened
// (so a retry after a lost or failed save updates instead of adding
// a second NPC), and on a failed save stays open showing the generic
// failure wording with its ref while keeping every field. In builder
// mode it shows the rank (none included) and no switch, saving
// through the host's callback as before (#381, #489). What this
// misses: the adventure page hosting the form and the database
// writing the item (the browser spec and savePlaysetItem's live
// tests).

interface SaveCall {
  playsetId: string;
  item: { id: string } & Record<string, unknown>;
}

const savePlaysetItem = vi.hoisted(() =>
  vi.fn(async (params: SaveCall) => {
    void params;
    return { itemId: "saved-id", itemKind: "npc" };
  })
);

vi.mock("api-calls/playsets/savePlaysetItem", () => ({
  savePlaysetItem,
}));

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();
const PLAYSET_ID = "11111111-1111-4111-8111-111111111111";

describe("PlaysetProposalEditForm hand mode (#743)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderForm(
    proposal: PlaysetProposal,
    handMode: Parameters<typeof PlaysetProposalEditForm>[0]["handMode"],
    onSave = vi.fn(async () => undefined)
  ) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetProposalEditForm
            proposal={proposal}
            onSave={onSave}
            onCancel={vi.fn()}
            {...(handMode ? { handMode } : {})}
          />
        </ThemeProvider>
      );
    });
    // The hand form renders in the shared form frame's dialog, a
    // portal on the body rather than inside this container.
    return { view: document.body, onSave };
  }

  function fieldByLabel(view: HTMLElement, label: string): HTMLElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((l) => l.textContent === label);
    if (!match) return null;
    const id = match.htmlFor;
    return id
      ? view.querySelector(`[id='${id}']`)
      : (match.parentElement?.querySelector("input, textarea, select") ??
        null);
  }

  function setFieldValue(field: HTMLElement | null, value: string) {
    if (!field) throw new Error("field not found");
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : field.tagName === "SELECT"
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    act(() => {
      field.dispatchEvent(
        new Event(field.tagName === "SELECT" ? "change" : "input", {
          bubbles: true,
        })
      );
    });
  }

  function buttonByText(view: HTMLElement, text: string): HTMLElement {
    const button = [...view.querySelectorAll("button")].find(
      (entry) => entry.textContent?.trim() === text
    );
    if (!button) throw new Error(`"${text}" button not found`);
    return button;
  }

  async function clickButton(view: HTMLElement, text: string) {
    act(() => {
      buttonByText(view, text).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function switchInput(view: HTMLElement): HTMLInputElement | null {
    return view.querySelector<HTMLInputElement>('input[type="checkbox"]');
  }

  it("adds a new NPC by hand through the adventure item save call, rank and switch off, then reports the save", async () => {
    const onSaved = vi.fn();
    const { view, onSave } = renderForm(
      { kind: "npc", name: "" },
      {
        playsetId: PLAYSET_ID,
        title: "Add person",
        onSaved,
      }
    );

    // Rank and the switch show in hand mode; the switch starts off
    // for a new NPC, with its "leave it off" line.
    const rankField = fieldByLabel(view, "Rank");
    expect(rankField).not.toBeNull();
    expect(view.textContent).toContain("Revealed when a campaign starts");
    expect(view.textContent).toContain("Leave it off to reveal it during play.");
    expect(switchInput(view)?.checked).toBe(false);

    setFieldValue(fieldByLabel(view, "Name"), "Harbour master Ilse");
    setFieldValue(rankField, "formidable");
    setFieldValue(
      fieldByLabel(view, "Voice"),
      "Clipped, never wastes a word"
    );
    setFieldValue(fieldByLabel(view, "Goal"), "Keep the harbour lights lit");
    setFieldValue(
      fieldByLabel(view, "Descriptor"),
      "Salt-stained coat and a lantern"
    );
    setFieldValue(fieldByLabel(view, "Public note"), "Ask at the tide gate.");
    setFieldValue(
      fieldByLabel(view, "GM-only note"),
      "She owes the harbormaster."
    );

    await clickButton(view, "Save");

    const savedId = (savePlaysetItem.mock.calls[0][0].item as { id: string })
      .id;
    expect(savedId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    expect(savePlaysetItem).toHaveBeenCalledWith({
      playsetId: PLAYSET_ID,
      item: {
        kind: "npc",
        name: "Harbour master Ilse",
        rank: "formidable",
        voice: "Clipped, never wastes a word",
        gmDetails: {
          goal: "Keep the harbour lights lit",
          descriptor: "Salt-stained coat and a lantern",
        },
        notes: {
          public: "Ask at the tide gate.",
          gmOnly: "She owes the harbormaster.",
        },
        id: savedId,
        sharedWithPlayers: false,
      },
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("keeps every field and the same id when the save call fails, showing the generic message with a ref, then saves on retry", async () => {
    savePlaysetItem
      .mockRejectedValueOnce(new Error("connection to db-internal-7 refused"))
      .mockResolvedValueOnce({ itemId: "saved-id", itemKind: "npc" });
    const onSaved = vi.fn();
    const { view } = renderForm(
      { kind: "npc", name: "" },
      {
        playsetId: PLAYSET_ID,
        title: "Add person",
        onSaved,
      }
    );

    setFieldValue(fieldByLabel(view, "Name"), "Harbour master Ilse");
    setFieldValue(fieldByLabel(view, "Rank"), "formidable");
    setFieldValue(fieldByLabel(view, "Voice"), "Clipped, never wastes a word");

    await clickButton(view, "Save");

    expect(view.textContent).toContain("The builder request failed. (ref: ");
    expect(view.textContent).not.toContain("db-internal-7");
    expect(onSaved).not.toHaveBeenCalled();
    const nameField = fieldByLabel(view, "Name") as HTMLInputElement | null;
    expect(nameField?.value).toBe("Harbour master Ilse");
    const voiceField = fieldByLabel(view, "Voice") as HTMLInputElement | null;
    expect(voiceField?.value).toBe("Clipped, never wastes a word");

    await clickButton(view, "Save");

    expect(savePlaysetItem).toHaveBeenCalledTimes(2);
    const firstId = (
      savePlaysetItem.mock.calls[0][0].item as { id: string }
    ).id;
    const secondId = (
      savePlaysetItem.mock.calls[1][0].item as { id: string }
    ).id;
    expect(secondId).toBe(firstId);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("edits a saved NPC under its own id with the switch reflecting its sharing", async () => {
    const npcId = "22222222-2222-4222-8222-222222222222";
    const onSaved = vi.fn();
    const { view } = renderForm(
      {
        kind: "npc",
        name: "Harbour master Ilse",
        rank: "dangerous",
        voice: "Clipped, never wastes a word",
        notes: { public: "Ask at the tide gate." },
      },
      {
        playsetId: PLAYSET_ID,
        itemId: npcId,
        sharedWithPlayers: true,
        title: "Edit Harbour master Ilse",
        onSaved,
      }
    );

    expect(switchInput(view)?.checked).toBe(true);
    const rankField = fieldByLabel(view, "Rank") as HTMLSelectElement | null;
    expect(rankField?.value).toBe("dangerous");

    setFieldValue(fieldByLabel(view, "Name"), "Harbour-master Ilse");
    await clickButton(view, "Save");

    expect(savePlaysetItem).toHaveBeenCalledWith({
      playsetId: PLAYSET_ID,
      item: expect.objectContaining({
        kind: "npc",
        name: "Harbour-master Ilse",
        id: npcId,
        sharedWithPlayers: true,
      }),
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("shows the rank in builder mode with no switch, and saves the chosen rank to the host", async () => {
    const proposal: PlaysetProposal = {
      kind: "npc",
      name: "Miri Tidewalker",
      voice: "Low and quick",
    };
    const { view, onSave } = renderForm(proposal, undefined);

    const rankField = fieldByLabel(view, "Rank");
    expect(rankField).not.toBeNull();
    expect((rankField as HTMLSelectElement).value).toBe("");
    expect(view.textContent).not.toContain("Revealed when a campaign starts");
    expect(switchInput(view)).toBeNull();

    // Every rank the ticket names is offered.
    const offered = [...rankField!.querySelectorAll("option")].map(
      (option) => option.value
    );
    expect(offered).toEqual([
      "",
      "troublesome",
      "dangerous",
      "formidable",
      "extreme",
      "epic",
    ]);

    setFieldValue(rankField, "epic");
    const saveButton = [...view.querySelectorAll("button")].find(
      (entry) => entry.getAttribute("aria-label") === "Save edited proposal"
    );
    expect(saveButton).toBeDefined();
    act(() => {
      saveButton!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "npc",
      name: "Miri Tidewalker",
      voice: "Low and quick",
      rank: "epic" satisfies PlaysetNPCRank,
    } satisfies PlaysetProposal);
    expect(savePlaysetItem).not.toHaveBeenCalled();
  });

  it("opens a saved NPC's hand edit with its rank, voice, GM details and both notes as Markdown (#743)", () => {
    const view = {
      npc: {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Harbour master Ilse",
        voice: "Clipped, never wastes a word",
        rank: "formidable",
        shared_with_players: false,
        image_filenames: ["ilse-portrait.png"],
      },
      gmDetails: {
        npc_id: "22222222-2222-4222-8222-222222222222",
        goal: "Keep the harbour lights lit",
        role: "Harbour pilot",
        descriptor: "Salt-stained coat",
        disposition: null,
        activity: null,
        first_look: "A lantern over one shoulder",
        revealed_aspect: "She was once a pirate",
      },
      publicNote: {
        note: {},
        content: markdownToYjsUpdate("Ask at the tide gate."),
      },
      gmOnlyNote: {
        note: {},
        content: markdownToYjsUpdate("She owes the harbormaster."),
      },
    } as unknown as PlaysetNPCView;

    expect(npcProposalOf(view)).toEqual({
      kind: "npc",
      name: "Harbour master Ilse",
      voice: "Clipped, never wastes a word",
      rank: "formidable",
      gmDetails: {
        goal: "Keep the harbour lights lit",
        role: "Harbour pilot",
        descriptor: "Salt-stained coat",
        firstLook: "A lantern over one shoulder",
        revealedAspect: "She was once a pirate",
      },
      notes: {
        public: "Ask at the tide gate.",
        gmOnly: "She owes the harbormaster.",
      },
    });
  });
});
