/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PlaysetProposalEditForm } from "../PlaysetProposalEditForm";
import {
  locationProposalOf,
  loreProposalOf,
} from "../../PlaysetPage/locationLoreProposalOf";
import type {
  PlaysetLocationView,
  PlaysetLoreView,
} from "api-calls/playsets/_getRef";
import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import type { PlaysetProposal } from "../../../../../supabase/functions/shared/playsetProposals";

// Seam under test: the proposal edit form's hand mode for places and
// lore entries (#744, following #743's NPC pattern) at its public
// boundary -- the one form used both for a builder proposal before
// Apply and for a place or lore entry made by hand on the adventure
// page. In hand mode the place form shows no map background field
// (pictures, maps and parents are not by hand yet), the
// "Revealed when a campaign starts" switch starts off for a new item, saving
// goes through the adventure item save call under an id the form
// picked when it opened, and a failed save stays open showing the
// generic failure wording with its ref while keeping every field,
// so a retry writes under the same id. An edit opens with the
// stored GM details (a location's `fields` record included) and
// both notes as Markdown, converted the way export does. What this
// misses: the adventure page hosting the forms and the database
// writing the items (the browser spec and savePlaysetItem's tests).

interface SaveCall {
  playsetId: string;
  item: { id: string } & Record<string, unknown>;
}

const savePlaysetItem = vi.hoisted(() =>
  vi.fn(async (params: SaveCall) => {
    void params;
    return { itemId: "saved-id", itemKind: "location" };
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

describe("PlaysetProposalEditForm hand mode for places and lore (#744)", () => {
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
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    act(() => {
      field.dispatchEvent(new Event("input", { bubbles: true }));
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

  it("adds a new place by hand through the adventure item save call, switch off and no map background field, then reports the save", async () => {
    const onSaved = vi.fn();
    const { view, onSave } = renderForm(
      { kind: "location", name: "" },
      {
        playsetId: PLAYSET_ID,
        title: "Add place",
        onSaved,
      }
    );

    expect(fieldByLabel(view, "Map background image")).toBeNull();
    expect(view.textContent).toContain("Revealed when a campaign starts");
    expect(switchInput(view)?.checked).toBe(false);

    setFieldValue(fieldByLabel(view, "Name"), "Saltmere harbour");
    setFieldValue(
      fieldByLabel(view, "Descriptor"),
      "Lantern-lit quay where the tide bells ring"
    );
    setFieldValue(
      fieldByLabel(view, "Trouble"),
      "Smugglers use the fog cellars"
    );
    setFieldValue(
      fieldByLabel(view, "Location features"),
      "Tide gate, fish market, fog cellars"
    );
    setFieldValue(
      fieldByLabel(view, "Public note"),
      "Ask for a boat at the tide gate."
    );
    setFieldValue(
      fieldByLabel(view, "GM-only note"),
      "The harbormaster takes a cut of every run."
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
        kind: "location",
        name: "Saltmere harbour",
        gmDetails: {
          descriptor: "Lantern-lit quay where the tide bells ring",
          trouble: "Smugglers use the fog cellars",
          locationFeatures: "Tide gate, fish market, fog cellars",
        },
        notes: {
          public: "Ask for a boat at the tide gate.",
          gmOnly: "The harbormaster takes a cut of every run.",
        },
        id: savedId,
        sharedWithPlayers: false,
      },
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("keeps every place field and the same id when the save call fails, showing the generic message with a ref, then saves on retry", async () => {
    savePlaysetItem
      .mockRejectedValueOnce(new Error("connection to db-internal-7 refused"))
      .mockResolvedValueOnce({ itemId: "saved-id", itemKind: "location" });
    const onSaved = vi.fn();
    const { view } = renderForm(
      { kind: "location", name: "" },
      {
        playsetId: PLAYSET_ID,
        title: "Add place",
        onSaved,
      }
    );

    setFieldValue(fieldByLabel(view, "Name"), "Saltmere harbour");
    setFieldValue(fieldByLabel(view, "Descriptor"), "Lantern-lit quay");
    setFieldValue(fieldByLabel(view, "GM-only note"), "Mind the fog cellars.");

    await clickButton(view, "Save");

    expect(view.textContent).toContain("The builder request failed. (ref: ");
    expect(view.textContent).not.toContain("db-internal-7");
    expect(onSaved).not.toHaveBeenCalled();
    const nameField = fieldByLabel(view, "Name") as HTMLInputElement | null;
    expect(nameField?.value).toBe("Saltmere harbour");
    const descriptorField = fieldByLabel(
      view,
      "Descriptor"
    ) as HTMLInputElement | null;
    expect(descriptorField?.value).toBe("Lantern-lit quay");
    const gmNoteField = fieldByLabel(
      view,
      "GM-only note"
    ) as HTMLInputElement | null;
    expect(gmNoteField?.value).toBe("Mind the fog cellars.");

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

  it("adds a lore entry by hand with the switch on, saving title and both notes through the adventure item save call", async () => {
    const onSaved = vi.fn();
    const { view } = renderForm(
      { kind: "lore", name: "" },
      {
        playsetId: PLAYSET_ID,
        title: "Add lore entry",
        onSaved,
      }
    );

    expect(switchInput(view)?.checked).toBe(false);
    setFieldValue(fieldByLabel(view, "Name"), "The drowned bell");
    setFieldValue(
      fieldByLabel(view, "Public note"),
      "It rings under the harbour at low tide."
    );
    setFieldValue(
      fieldByLabel(view, "GM-only note"),
      "Whoever hears it owes the sea a name."
    );
    act(() => {
      switchInput(view)?.click();
    });

    await clickButton(view, "Save");

    const savedId = (savePlaysetItem.mock.calls[0][0].item as { id: string })
      .id;
    expect(savedId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    expect(savePlaysetItem).toHaveBeenCalledWith({
      playsetId: PLAYSET_ID,
      item: {
        kind: "lore",
        name: "The drowned bell",
        notes: {
          public: "It rings under the harbour at low tide.",
          gmOnly: "Whoever hears it owes the sea a name.",
        },
        id: savedId,
        sharedWithPlayers: true,
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("edits a saved lore entry under its own id with the switch reflecting its sharing", async () => {
    const loreId = "33333333-3333-4333-8333-333333333333";
    const onSaved = vi.fn();
    const { view } = renderForm(
      {
        kind: "lore",
        name: "The drowned bell",
        notes: { public: "It rings under the harbour at low tide." },
      },
      {
        playsetId: PLAYSET_ID,
        itemId: loreId,
        sharedWithPlayers: true,
        title: "Edit The drowned bell",
        onSaved,
      }
    );

    expect(switchInput(view)?.checked).toBe(true);
    setFieldValue(
      fieldByLabel(view, "Name"),
      "The drowned bell of Saltmere"
    );
    await clickButton(view, "Save");

    expect(savePlaysetItem).toHaveBeenCalledWith({
      playsetId: PLAYSET_ID,
      item: expect.objectContaining({
        kind: "lore",
        name: "The drowned bell of Saltmere",
        id: loreId,
        sharedWithPlayers: true,
      }),
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("opens a saved place's hand edit with its GM details, fields record and both notes as Markdown, and no map or parent (#744)", () => {
    const view = {
      location: {
        id: "44444444-4444-4444-8444-444444444444",
        name: "Saltmere harbour",
        parent_location_id: "55555555-5555-4555-8555-555555555555",
        image_filenames: ["harbour.png"],
        shared_with_players: false,
        map: { "0": { "0": { type: "location", locationIds: [] } } },
        map_background_image_filename: "harbour-map.png",
      },
      gmDetails: {
        location_id: "44444444-4444-4444-8444-444444444444",
        fields: { Harbour: "Tide gate" },
        descriptor: "Lantern-lit quay",
        trouble: null,
        location_features: "Fog cellars",
      },
      publicNote: {
        note: {},
        content: markdownToYjsUpdate("Ask for a boat at the tide gate."),
      },
      gmOnlyNote: {
        note: {},
        content: markdownToYjsUpdate("Mind the fog cellars."),
      },
    } as unknown as PlaysetLocationView;

    expect(locationProposalOf(view)).toEqual({
      kind: "location",
      name: "Saltmere harbour",
      gmDetails: {
        fields: { Harbour: "Tide gate" },
        descriptor: "Lantern-lit quay",
        locationFeatures: "Fog cellars",
      },
      notes: {
        public: "Ask for a boat at the tide gate.",
        gmOnly: "Mind the fog cellars.",
      },
    });
  });

  it("opens a saved lore entry's hand edit with its name and both notes as Markdown (#744)", () => {
    const view = {
      lore: {
        id: "66666666-6666-4666-8666-666666666666",
        name: "The drowned bell",
        shared_with_players: false,
        tags: ["saltmere"],
        image_filenames: ["bell.png"],
      },
      publicNote: {
        note: {},
        content: markdownToYjsUpdate("It rings under the harbour."),
      },
      gmOnlyNote: {
        note: {},
        content: markdownToYjsUpdate("Whoever hears it owes the sea."),
      },
    } as unknown as PlaysetLoreView;

    expect(loreProposalOf(view)).toEqual({
      kind: "lore",
      name: "The drowned bell",
      notes: {
        public: "It rings under the harbour.",
        gmOnly: "Whoever hears it owes the sea.",
      },
    });
  });
});
