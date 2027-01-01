/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter, useLocation } from "react-router-dom";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// APP_VERSION is a build-time define (vite.config.ts) the export dialog
// stamps into its manifest; these tests render outside that build.
(
  globalThis as unknown as { APP_VERSION: string }
).APP_VERSION = "test";

const getPlaysetRow = vi.hoisted(() => vi.fn());
const updatePlayset = vi.hoisted(() => vi.fn());
const deletePlayset = vi.hoisted(() => vi.fn());
const countPlaysetCampaignWorlds = vi.hoisted(() => vi.fn());
const listPlaysetLocations = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const deletePlaysetLocation = vi.hoisted(() => vi.fn());
const listPlaysetNPCs = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const deletePlaysetNPC = vi.hoisted(() => vi.fn());
const listPlaysetLore = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const deletePlaysetLore = vi.hoisted(() => vi.fn());
const listPlaysetRandomTables = vi.hoisted(() =>
  vi.fn().mockResolvedValue([])
);
const deletePlaysetRandomTable = vi.hoisted(() => vi.fn());
const listPlaysetChapters = vi.hoisted(() =>
  vi.fn().mockResolvedValue([])
);
const navigate = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ playsetId: "playset-1" }),
    useNavigate: () => navigate,
  };
});
vi.mock("api-calls/playsets/getPlaysetRow", () => ({
  getPlaysetRow,
}));
vi.mock("api-calls/playsets/updatePlayset", () => ({
  updatePlayset,
}));
vi.mock("api-calls/playsets/deletePlayset", () => ({
  deletePlayset,
}));
vi.mock("api-calls/playsets/countPlaysetCampaignWorlds", () => ({
  countPlaysetCampaignWorlds,
}));
vi.mock("api-calls/playsets/listPlaysetLocations", () => ({
  listPlaysetLocations,
}));
vi.mock("api-calls/playsets/deletePlaysetLocation", () => ({
  deletePlaysetLocation,
}));
vi.mock("api-calls/playsets/listPlaysetNPCs", () => ({
  listPlaysetNPCs,
}));
vi.mock("api-calls/playsets/deletePlaysetNPC", () => ({
  deletePlaysetNPC,
}));
vi.mock("api-calls/playsets/listPlaysetLore", () => ({
  listPlaysetLore,
}));
vi.mock("api-calls/playsets/deletePlaysetLore", () => ({
  deletePlaysetLore,
}));
vi.mock("api-calls/playsets/playsetRandomTables", () => ({
  listPlaysetRandomTables,
  deletePlaysetRandomTable,
}));
vi.mock("api-calls/playsets/listPlaysetChapters", () => ({
  listPlaysetChapters,
}));
// The Pictures section's library (#843): an empty one here, so the
// page's headings and counts stay as this suite pins them.
vi.mock("api-calls/playsets/playsetPictures", () => ({
  listPlaysetPictures: vi.fn().mockResolvedValue([]),
  countPlaysetPictures: vi.fn().mockResolvedValue(0),
  PICTURE_KIND_CHIPS: [
    { value: "all", label: "All" },
    { value: "map", label: "Map" },
    { value: "portrait", label: "Portrait" },
    { value: "handout", label: "Handout" },
    { value: "lore", label: "Lore" },
    { value: "scene", label: "Scene" },
    { value: "other", label: "Other" },
  ],
  adventurePictureAdapter: () => ({ save: vi.fn() }),
  loadPicturePreview: vi.fn(),
  loadPictureFile: vi.fn(),
  updatePlaysetPicture: vi.fn(),
  deletePlaysetPicture: vi.fn(),
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => confirm,
}));
// The suggested-ruleset picker (#742) reads the ruleset catalogue
// through this hook; this suite proves who may save the page's
// fields, so the hook answers with the two built-in entries.
vi.mock("hooks/useRulesetCatalogue", () => ({
  useRulesetCatalogue: () => ({
    entries: [
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
      {
        id: "starforged",
        name: "Starforged",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ],
    loadFailed: false,
    loadFailureRef: null,
    pickedId: "classic",
    setPickedId: vi.fn(),
  }),
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: {
    label?: React.ReactNode;
    subLabel?: React.ReactNode;
    actions?: React.ReactNode;
    children?: React.ReactNode;
  }) =>
    props.children ? (
      <div>{props.children}</div>
    ) : (
      <div>
        <h1>{props.label}</h1>
        {props.subLabel}
        {props.actions}
      </div>
    ),
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: { children?: React.ReactNode; setup?: boolean }) => (
    <div data-setup={String(Boolean(props.setup))}>{props.children}</div>
  ),
}));
// The markdown editor and renderer are boundaries here: this suite proves
// who may edit and what a save asks for, so the editor is a plain textarea
// wired to the same props the real editor takes.
vi.mock("components/shared/RichTextEditor/MarkdownEditor", () => ({
  MarkdownEditor: (props: {
    label: string;
    content: string;
    onChange: (markdown: string) => void;
    onBlur: () => void;
  }) => (
    <textarea
      aria-label={props.label}
      value={props.content}
      onChange={(e) => props.onChange(e.target.value)}
      onBlur={props.onBlur}
    />
  ),
}));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => (
    <div>{props.markdown}</div>
  ),
}));

type TestState = {
  auth: { uid: string };
};

const state: TestState = {
  auth: { uid: "me" },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { PlaysetPage } from "../PlaysetPage";
import { markdownToYjsUpdate } from "services/export/markdownToYjs";

const theme = createTheme();

function playsetRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "playset-1",
    name: "The Drowned Coast",
    creator: "me",
    description: "A starter world.",
    introduction: "Welcome to the opening.",
    content_filter: {},
    suggested_ruleset_id: null,
    use_setting_truths: false,
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

describe("PlaysetPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    // Every test starts from these mocks: none relies on one an
    // earlier test's cleanup left behind.
    vi.clearAllMocks();
    listPlaysetLocations.mockResolvedValue([]);
    listPlaysetNPCs.mockResolvedValue([]);
    listPlaysetLore.mockResolvedValue([]);
    listPlaysetRandomTables.mockResolvedValue([]);
    listPlaysetChapters.mockResolvedValue([]);
    state.auth.uid = "me";
    confirm.mockResolvedValue(undefined);
    countPlaysetCampaignWorlds.mockResolvedValue(0);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  // The memory router's own address, so a test can prove a link moves
  // within the app (this address changes) rather than loading a page
  // (it would not).
  function LocationProbe() {
    const location = useLocation();
    return (
      <div data-testid="location">
        {location.pathname}
        {location.search}
      </div>
    );
  }

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  async function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <PlaysetPage />
            <LocationProbe />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  function fieldByLabel(view: HTMLElement, label: string): HTMLElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((l) => l.textContent === label);
    if (!match) {
      return null;
    }
    const id = match.htmlFor;
    return id
      ? view.querySelector(`[id='${id}']`)
      : match.parentElement?.querySelector("input, textarea") ?? null;
  }

  // The header's pencil and its dialog (ticket #734): the pencil
  // stands in the page, the dialog portals to the document body.
  const EDIT_BUTTON_LABEL = "Edit name and description";

  async function openEditDialog() {
    const pencil = document.body.querySelector(
      `button[aria-label="${EDIT_BUTTON_LABEL}"]`
    ) as HTMLElement | null;
    expect(pencil).not.toBeNull();
    await act(async () => {
      pencil!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function dialogField(label: string): HTMLInputElement | null {
    return fieldByLabel(document.body, label) as HTMLInputElement | null;
  }

  async function clickDialogButton(text: string) {
    const button = [
      ...document.body.querySelectorAll('[role="dialog"] button'),
    ].find((b) => b.textContent?.trim() === text) as HTMLElement | undefined;
    expect(button).not.toBeUndefined();
    await act(async () => {
      button!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function openMoreMenu() {
    const more = document.body.querySelector(
      'button[aria-label="More actions"]'
    ) as HTMLElement | null;
    expect(more).not.toBeNull();
    await act(async () => {
      more!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function menuItem(text: string): HTMLElement | undefined {
    return [
      ...document.body.querySelectorAll('[role="menuitem"]'),
    ].find((item) => item.textContent?.trim() === text) as
      | HTMLElement
      | undefined;
  }

  async function clickMenuItem(text: string) {
    const item = menuItem(text);
    expect(item).not.toBeUndefined();
    await act(async () => {
      item!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
    const proto =
      textarea.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("shows the creator the adventure name as the heading, its description as the subtitle, the introduction editor, and a pencil to edit name and description (#734)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    expect(getPlaysetRow).toHaveBeenCalledWith({ playsetId: "playset-1" });
    expect(view.querySelector("h1")?.textContent).toBe("The Drowned Coast");
    expect(view.textContent).toContain("A starter world.");
    expect(fieldByLabel(view, "Playset name")).toBeNull();
    // The content's own Description field is gone: the header carries
    // the description now.
    expect(fieldByLabel(view, "Description")).toBeNull();
    expect(
      view.querySelector("textarea[aria-label='Introduction']")
    ).not.toBeNull();
    expect(
      view.querySelector(`button[aria-label="${EDIT_BUTTON_LABEL}"]`)
    ).not.toBeNull();
    // Delete sits in the More actions menu, not in the header row.
    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent
    );
    expect(buttons).toContain("More actions");
    expect(buttons).not.toContain("Delete playset");
  });

  it("shows the creator exactly one filled button, Start campaign, with Save content filters outlined (#734)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const filled = [...view.querySelectorAll("button, a")].filter((b) =>
      b.className.includes("MuiButton-contained")
    );
    expect(filled).toHaveLength(1);
    expect(
      filled[0].getAttribute("aria-label") ?? filled[0].textContent?.trim()
    ).toBe("Start campaign");
    const saveFilters = [...view.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Save content filters"
    );
    expect(saveFilters).not.toBeUndefined();
    expect(saveFilters!.className).toContain("MuiButton-outlined");
    expect(saveFilters!.className).not.toContain("MuiButton-contained");
  });

  it("shows the creator the banner's exact sentence and no other banner text, and no on-screen playset (#734)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const sentence =
      "Everything except the introduction starts hidden from your players until you reveal it in a campaign.";
    const alerts = [...view.querySelectorAll('[role="alert"]')];
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent?.trim()).toBe(sentence);
    expect(view.textContent?.toLowerCase()).not.toContain("playset");
    // The page frame carries the setup flag, so the theme's 44 px
    // rule covers this page and what it opens (#734).
    expect(view.querySelector("[data-setup='true']")).not.toBeNull();
  });

  it("saves the creator's introduction on blur and name plus description from the pencil dialog (#734)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    updatePlayset.mockImplementation(
      async (params: Record<string, unknown>) =>
        playsetRow({ ...params, updated_at: "2026-12-20T00:01:00.000Z" })
    );

    const view = await renderPage();

    const intro = view.querySelector<HTMLTextAreaElement>(
      "textarea[aria-label='Introduction']"
    );
    expect(intro).not.toBeNull();
    await act(async () => {
      setTextareaValue(intro!, "A rewritten opening.");
      intro!.dispatchEvent(new Event("focusout", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      introduction: "A rewritten opening.",
    });

    await openEditDialog();
    const nameField = dialogField("Name");
    const descriptionField = dialogField("Description");
    expect(nameField?.value).toBe("The Drowned Coast");
    expect(descriptionField?.value).toBe("A starter world.");
    await act(async () => {
      setTextareaValue(
        nameField as unknown as HTMLTextAreaElement,
        "The Drowned Coast II"
      );
      setTextareaValue(
        descriptionField as unknown as HTMLTextAreaElement,
        "A new description."
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await clickDialogButton("Save");
    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      name: "The Drowned Coast II",
      description: "A new description.",
    });
  });

  it("shows the later save's row when two saves overlap", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    const firstSave = deferred<unknown>();
    const secondSave = deferred<unknown>();
    updatePlayset
      .mockImplementationOnce(() => firstSave.promise)
      .mockImplementationOnce(() => secondSave.promise);

    const view = await renderPage();

    // Two edits in quick succession, neither save answered yet: an
    // introduction blur, then the pencil dialog's Save.
    const intro = view.querySelector<HTMLTextAreaElement>(
      "textarea[aria-label='Introduction']"
    );
    expect(intro).not.toBeNull();
    await act(async () => {
      setTextareaValue(intro!, "A rewritten opening.");
      intro!.dispatchEvent(new Event("focusout", { bubbles: true }));
    });
    await openEditDialog();
    await act(async () => {
      setTextareaValue(
        dialogField("Name") as unknown as HTMLTextAreaElement,
        "The Drowned Coast II"
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await clickDialogButton("Save");
    expect(updatePlayset).toHaveBeenCalledTimes(2);

    // The later save (the dialog) answers first, then the earlier one
    // (the introduction) arrives last.
    await act(async () => {
      secondSave.resolve(
        playsetRow({
          name: "The Drowned Coast II",
          introduction: "A rewritten opening.",
          updated_at: "2026-12-20T00:02:00.000Z",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      firstSave.resolve(
        playsetRow({
          introduction: "A rewritten opening.",
          updated_at: "2026-12-20T00:01:00.000Z",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The page keeps the later save's row: the new name still shows.
    expect(view.querySelector("h1")?.textContent).toBe("The Drowned Coast II");
  });

  it("keeps the saved name when the dialog's name is left blank, saving the description (#734)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    updatePlayset.mockImplementation(
      async (params: Record<string, unknown>) =>
        playsetRow({ ...params, updated_at: "2026-12-20T00:01:00.000Z" })
    );

    await renderPage();
    await openEditDialog();
    await act(async () => {
      setTextareaValue(
        dialogField("Name") as unknown as HTMLTextAreaElement,
        "   "
      );
      setTextareaValue(
        dialogField("Description") as unknown as HTMLTextAreaElement,
        "A new description."
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await clickDialogButton("Save");

    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      name: "The Drowned Coast",
      description: "A new description.",
    });
  });

  it("shows the saved values again when an edit fails to save", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    updatePlayset.mockRejectedValue(new Error("playsets request failed: boom"));

    const view = await renderPage();

    const intro = view.querySelector<HTMLTextAreaElement>(
      "textarea[aria-label='Introduction']"
    );
    expect(intro).not.toBeNull();
    await act(async () => {
      setTextareaValue(intro!, "Unsaved opening.");
      intro!.dispatchEvent(new Event("focusout", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      introduction: "Unsaved opening.",
    });
    const resetIntro = view.querySelector<HTMLTextAreaElement>(
      "textarea[aria-label='Introduction']"
    );
    expect(resetIntro?.value).toBe("Welcome to the opening.");
  });

  it("shows another signed-in user the name, description and introduction with no edit or delete controls", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    expect(view.querySelector("h1")?.textContent).toBe("The Drowned Coast");
    expect(view.textContent).toContain("A starter world.");
    expect(view.textContent).toContain("Welcome to the opening.");
    // No pencil for anyone but the creator (#734).
    expect(
      view.querySelector(`button[aria-label="${EDIT_BUTTON_LABEL}"]`)
    ).toBeNull();
    expect(fieldByLabel(view, "Name")).toBeNull();
    expect(fieldByLabel(view, "Description")).toBeNull();
    expect(
      view.querySelector("textarea[aria-label='Introduction']")
    ).toBeNull();
    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent
    );
    expect(buttons).not.toContain("Delete playset");
    expect(buttons).not.toContain("More actions");
    // The creator's banner never shows to anyone else (#734).
    expect(view.textContent).not.toContain(
      "Everything except the introduction starts hidden from your players until you reveal it in a campaign."
    );
    // The Locations, NPCs and Lore sections are the creator's alone
    // (#363, #364, #365): they are not rendered and their content is
    // never read.
    expect(view.textContent).not.toContain("Locations");
    expect(listPlaysetLocations).not.toHaveBeenCalled();
    expect(view.textContent).not.toContain("NPCs");
    expect(listPlaysetNPCs).not.toHaveBeenCalled();
    expect(view.textContent).not.toContain("Lore");
    expect(listPlaysetLore).not.toHaveBeenCalled();
    expect(view.textContent).not.toContain("Random tables");
    expect(listPlaysetRandomTables).not.toHaveBeenCalled();
    expect(view.textContent).not.toContain("Plot steps");
    expect(listPlaysetChapters).not.toHaveBeenCalled();
  });

  it("shows the creator the Locations section with GM details and notes as Markdown, and deletes a location from it", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetLocations.mockResolvedValue([
      {
        location: {
          id: "location-1",
          playset_id: "playset-1",
          name: "Harbour Town",
          shared_with_players: false,
        },
        gmDetails: {
          location_id: "location-1",
          fields: { danger: "low" },
          descriptor: "A busy harbour",
          trouble: "The tide floods the lower streets",
          location_features: "Old lighthouse",
          updated_at: "2026-12-20T00:00:00.000Z",
        },
        publicNote: {
          note: { id: "note-1", gm_only: false },
          content: markdownToYjsUpdate("Harbour **lights** are on."),
        },
        gmOnlyNote: {
          note: { id: "note-2", gm_only: true },
          content: markdownToYjsUpdate("Ask for Miri at the tide gate."),
        },
      },
    ]);
    deletePlaysetLocation.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(listPlaysetLocations).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(view.textContent).toContain("Locations");
    expect(view.textContent).toContain("Harbour Town");
    expect(view.textContent).toContain("Hidden from players");
    expect(view.textContent).toContain("A busy harbour");
    expect(view.textContent).toContain(
      "The tide floods the lower streets"
    );
    expect(view.textContent).toContain("Old lighthouse");
    // The notes arrive as saved Yjs bytes and show converted to Markdown.
    expect(view.textContent).toContain("**lights**");
    expect(view.textContent).toContain("Ask for Miri at the tide gate.");

    const deleteButton = [...view.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Delete location Harbour Town"
    );
    expect(deleteButton).not.toBeUndefined();
    await act(async () => {
      deleteButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(deletePlaysetLocation).toHaveBeenCalledWith({
      locationId: "location-1",
    });
    expect(view.textContent).not.toContain("Harbour Town");
    expect(view.textContent).toContain("No locations yet.");
  });

  it("labels a location's GM details the way the builder's proposal card does, with its own fields first", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetLocations.mockResolvedValue([
      {
        location: {
          id: "location-1",
          playset_id: "playset-1",
          name: "Harbour Town",
          shared_with_players: false,
        },
        gmDetails: {
          location_id: "location-1",
          fields: { danger: "low" },
          descriptor: "A busy harbour",
          trouble: "The tide floods the lower streets",
          location_features: "Old lighthouse",
          updated_at: "2026-12-20T00:00:00.000Z",
        },
        publicNote: undefined,
        gmOnlyNote: undefined,
      },
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain(
      "danger: lowDescriptor: A busy harbourTrouble: The tide floods the lower streetsLocation features: Old lighthouse"
    );
  });

  it("labels an NPC's GM details the way the builder's proposal card does, skipping empty ones", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetNPCs.mockResolvedValue([
      {
        npc: {
          id: "npc-1",
          playset_id: "playset-1",
          name: "Miri",
          shared_with_players: false,
          voice: null,
          image_filenames: [],
        },
        gmDetails: {
          npc_id: "npc-1",
          goal: "Keep the harbour lights lit",
          role: null,
          descriptor: "Salt-stained coat",
          disposition: "Wary",
          activity: "",
          first_look: "A lantern over one shoulder",
          revealed_aspect: "She was once a pirate",
          updated_at: "2026-12-20T00:00:00.000Z",
        },
        publicNote: undefined,
        gmOnlyNote: undefined,
      },
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain(
      "Goal: Keep the harbour lights litDescriptor: Salt-stained coatDisposition: WaryFirst look: A lantern over one shoulderRevealed aspect: She was once a pirate"
    );
    expect(view.textContent).not.toContain("Role:");
    expect(view.textContent).not.toContain("Activity:");
  });

  it("shows the creator the NPCs section with voice, GM details and notes as Markdown, and deletes an NPC from it", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetNPCs.mockResolvedValue([
      {
        npc: {
          id: "npc-1",
          playset_id: "playset-1",
          name: "Miri",
          shared_with_players: false,
          voice: "Low and unhurried",
          image_filenames: [],
        },
        gmDetails: {
          npc_id: "npc-1",
          goal: "Keep the harbour lights lit",
          role: "Harbour master",
          descriptor: "Salt-stained coat",
          disposition: "Wary",
          activity: "Patrolling the quay",
          first_look: "A lantern over one shoulder",
          revealed_aspect: "She was once a pirate",
          updated_at: "2026-12-20T00:00:00.000Z",
        },
        publicNote: {
          note: { id: "note-1", gm_only: false },
          content: markdownToYjsUpdate("Ask for **Miri** by name."),
        },
        gmOnlyNote: {
          note: { id: "note-2", gm_only: true },
          content: markdownToYjsUpdate("She owes the tide gate a favour."),
        },
      },
    ]);
    deletePlaysetNPC.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(listPlaysetNPCs).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(view.textContent).toContain("NPCs");
    expect(view.textContent).toContain("Miri");
    expect(view.textContent).toContain("Low and unhurried");
    expect(view.textContent).toContain("Keep the harbour lights lit");
    expect(view.textContent).toContain("Harbour master");
    expect(view.textContent).toContain("She was once a pirate");
    // The notes arrive as saved Yjs bytes and show converted to Markdown.
    expect(view.textContent).toContain("**Miri**");
    expect(view.textContent).toContain("She owes the tide gate a favour.");

    const deleteButton = [...view.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Delete NPC Miri"
    );
    expect(deleteButton).not.toBeUndefined();
    await act(async () => {
      deleteButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(deletePlaysetNPC).toHaveBeenCalledWith({ npcId: "npc-1" });
    expect(view.textContent).not.toContain("Keep the harbour lights lit");
    expect(view.textContent).toContain("No NPCs yet.");
  });

  it("shows the creator the Lore section with tags and notes as Markdown, and deletes a lore entry from it", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetLore.mockResolvedValue([
      {
        lore: {
          id: "lore-1",
          playset_id: "playset-1",
          name: "The Sunken Vault",
          shared_with_players: false,
          tags: ["harbour", "old"],
          image_filenames: [],
        },
        publicNote: {
          note: { id: "note-1", gm_only: false },
          content: markdownToYjsUpdate("The vault lies under **harbour** water."),
        },
        gmOnlyNote: {
          note: { id: "note-2", gm_only: true },
          content: markdownToYjsUpdate("Only Miri knows the vault key."),
        },
      },
    ]);
    deletePlaysetLore.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(listPlaysetLore).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(view.textContent).toContain("Lore");
    expect(view.textContent).toContain("The Sunken Vault");
    expect(view.textContent).toContain("Hidden from players");
    expect(view.textContent).toContain("harbour");
    expect(view.textContent).toContain("old");
    // The notes arrive as saved Yjs bytes and show converted to Markdown.
    expect(view.textContent).toContain("**harbour**");
    expect(view.textContent).toContain("Only Miri knows the vault key.");

    const deleteButton = [...view.querySelectorAll("button")].find(
      (b) =>
        b.getAttribute("aria-label") ===
        "Delete lore entry The Sunken Vault"
    );
    expect(deleteButton).not.toBeUndefined();
    await act(async () => {
      deleteButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(deletePlaysetLore).toHaveBeenCalledWith({ loreId: "lore-1" });
    expect(view.textContent).not.toContain("The Sunken Vault");
    expect(view.textContent).toContain("No lore yet.");
  });

  it("asks about a lore entry's notes and images, not GM details, when deleting it", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetLore.mockResolvedValue([
      {
        lore: {
          id: "lore-1",
          playset_id: "playset-1",
          name: "The Sunken Vault",
          shared_with_players: false,
          tags: [],
          image_filenames: [],
        },
        publicNote: undefined,
        gmOnlyNote: undefined,
      },
    ]);
    deletePlaysetLore.mockResolvedValue(undefined);

    const view = await renderPage();

    const deleteButton = [...view.querySelectorAll("button")].find(
      (b) =>
        b.getAttribute("aria-label") === "Delete lore entry The Sunken Vault"
    );
    expect(deleteButton).not.toBeUndefined();
    await act(async () => {
      deleteButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    const prompt = confirm.mock.calls[0][0] as { description?: string };
    expect(typeof prompt.description).toBe("string");
    // Lore has notes and images but no GM details, so the prompt must
    // not warn about GM details it does not have.
    expect(prompt.description).not.toContain("GM details");
  });

  it("shows the creator the Random tables section with its ranges, and deletes a table from it", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetRandomTables.mockResolvedValue([
      {
        id: "table-1",
        playset_id: "playset-1",
        name: "Weather",
        shared_with_players: false,
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      },
    ]);
    deletePlaysetRandomTable.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(listPlaysetRandomTables).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(view.textContent).toContain("Random tables");
    expect(view.textContent).toContain("Weather");
    expect(view.textContent).toContain("GM only");
    expect(view.textContent).toContain("1 - 3: Calm");
    expect(view.textContent).toContain("4 - 6: Storm");

    const deleteButton = [...view.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Delete random table Weather"
    );
    expect(deleteButton).not.toBeUndefined();
    await act(async () => {
      deleteButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(deletePlaysetRandomTable).toHaveBeenCalledWith({
      randomTableId: "table-1",
    });
    expect(view.textContent).not.toContain("Weather");
    expect(view.textContent).toContain("No random tables yet.");
  });

  it("shows a shared random table's row as Players can see this, with no GM only chip (#827)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetRandomTables.mockResolvedValue([
      {
        id: "table-1",
        playset_id: "playset-1",
        name: "Weather",
        shared_with_players: true,
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      },
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain("Weather");
    expect(view.textContent).toContain("Players can see this");
    expect(view.textContent).not.toContain("GM only");
  });

  it("prints a single-face random-table range as one number, as the oracle dialog does (#683)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetRandomTables.mockResolvedValue([
      {
        id: "table-1",
        playset_id: "playset-1",
        name: "Weather",
        shared_with_players: false,
        die_size: 6,
        rows: [
          { low: 1, high: 5, result: "Calm" },
          { low: 6, high: 6, result: "Storm" },
        ],
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      },
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain("1 - 5: Calm");
    expect(view.textContent).toContain("6: Storm");
    expect(view.textContent).not.toContain("6 - 6");
    expect(view.textContent).not.toContain("6-6");
  });

  it("shows the creator the Story section as chapters with their scenes in order, and no plot step section (#838)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    const chapter = (
      id: string,
      title: string,
      sortOrder: number,
      summary = ""
    ) => ({
      id,
      playset_id: "playset-1",
      title,
      summary,
      sort_order: sortOrder,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
    });
    const scene = (
      id: string,
      chapterId: string,
      title: string,
      sortOrder: number
    ) => ({
      id,
      playset_id: "playset-1",
      chapter_id: chapterId,
      sort_order: sortOrder,
      title,
      opening: "",
      stakes: "",
      intent: "",
      win_outcome: "",
      lose_outcome: "",
      skip_outcome: "",
      notes: "",
      npc_ids: [],
      place_ids: [],
      handout_ids: [],
      threat_ids: [],
      picture_ids: [],
      passage_book: null,
      passage_section: null,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
    });
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapter("chapter-1", "Low Tide", 0, "**The sea** takes the lower streets."),
        scenes: [
          scene("scene-1", "chapter-1", "The Harbour-master's Offer", 0),
          scene("scene-2", "chapter-1", "The Fish-wife's Warning", 1),
        ],
      },
      {
        chapter: chapter("chapter-2", "What the Water Keeps", 1),
        scenes: [scene("scene-3", "chapter-2", "Down to the Ledger-house", 0)],
      },
    ]);

    const view = await renderPage();

    expect(listPlaysetChapters).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(view.textContent).toContain("Story");
    // The chapter's summary renders as Markdown, through the renderer.
    expect(view.textContent).toContain("**The sea** takes the lower streets.");
    // The plot step section is gone from the page (#838).
    expect(view.textContent).not.toContain("Plot steps");
    expect(view.textContent).not.toContain("No plot steps yet.");

    // Chapters stand in story order, each with its scenes in order
    // under it: the headings run down the page in that order, and the
    // Pictures section's library heading (#843) closes the page.
    const headings = [...view.querySelectorAll("h3, h4")].map(
      (heading) => heading.textContent
    );
    expect(headings).toEqual([
      "Low Tide",
      "The Harbour-master's Offer",
      "The Fish-wife's Warning",
      "What the Water Keeps",
      "Down to the Ledger-house",
      "Library (0)",
    ]);
  });

  it("says the story could not be loaded when its read fails, and that there are no chapters when there are none (#838)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    listPlaysetChapters.mockRejectedValue(new Error("boom"));

    const failed = await renderPage();
    expect(failed.textContent).toContain("The story could not be loaded.");

    act(() => root?.unmount());
    container?.remove();

    listPlaysetChapters.mockResolvedValue([]);
    const empty = await renderPage();
    expect(empty.textContent).toContain("No chapters yet.");
    expect(empty.textContent).not.toContain("The story could not be loaded.");
  });

  it("reports the Story section's loaded chapters and scenes so an adventure holding either is not empty (#838, #748)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow({ introduction: "" }));
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: {
          id: "chapter-1",
          playset_id: "playset-1",
          title: "Low Tide",
          summary: "",
          sort_order: 0,
          created_at: "2027-01-01T00:00:00.000Z",
          updated_at: "2027-01-01T00:00:00.000Z",
        },
        scenes: [],
      },
    ]);

    const view = await renderPage();

    // A chapter with no scenes still fills the adventure: the
    // empty-state panel and its line stay away.
    expect(view.textContent).not.toContain(
      "This adventure is empty. Add a person, a place, a lore entry or a table, or write the introduction."
    );
    expect(view.textContent).toContain("Low Tide");
  });

  it("holds Export, then a divider, then Archive, then Delete in red in the More actions menu (#734, #833)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    deletePlayset.mockResolvedValue({ outcome: "deleted", campaignCount: 0 });

    await renderPage();
    await openMoreMenu();

    const items = [
      ...document.body.querySelectorAll('[role="menu"] > *'),
    ].map((node) =>
      node.tagName === "HR" ? "separator" : node.getAttribute("role")
    );
    expect(items).toEqual([
      "menuitem",
      "separator",
      "menuitem",
      "menuitem",
    ]);
    expect(menuItem("Export")).toBeTruthy();
    expect(menuItem("Archive")).toBeTruthy();
    const remove = menuItem("Delete") as HTMLElement;
    expect(remove).toBeTruthy();
    expect(getComputedStyle(remove).color).not.toBe(
      getComputedStyle(menuItem("Export") as HTMLElement).color
    );

    await clickMenuItem("Delete");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deletePlayset).toHaveBeenCalledWith({ playsetId: "playset-1" });
    expect(navigate).toHaveBeenCalledWith("/adventures");
  });

  it("offers Archive instead of deleting when campaigns use the adventure, and archiving shows the chip and disables Start campaign (#833)", async () => {
    countPlaysetCampaignWorlds.mockResolvedValue(2);
    getPlaysetRow.mockResolvedValue(playsetRow());
    updatePlayset.mockResolvedValue(
      playsetRow({
        archived_at: "2027-01-01T00:00:00.000Z",
        updated_at: "2027-01-01T00:00:00.000Z",
      })
    );

    await renderPage();
    await openMoreMenu();
    await clickMenuItem("Delete");

    // The explanation stands, and nothing was deleted (or confirmed).
    expect(countPlaysetCampaignWorlds).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(deletePlayset).not.toHaveBeenCalled();
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(
      "2 campaigns use this adventure, so it can't be deleted. Archive it instead: it leaves your list and keeps working in those campaigns."
    );

    await clickDialogButton("Archive");

    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      archivedAt: expect.any(String),
    });
    expect(deletePlayset).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toContain("Archived");
    expect(
      document.body.textContent
    ).toContain(
      "Unarchive this adventure to start a campaign from it."
    );
    const startButton = [
      ...document.body.querySelectorAll("button"),
    ].find((b) => b.textContent?.trim() === "Start campaign");
    expect(startButton).toBeTruthy();
    expect((startButton as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an archived adventure's chip and line, and Unarchive in place of Archive restores Start campaign (#833)", async () => {
    getPlaysetRow.mockResolvedValue(
      playsetRow({ archived_at: "2027-01-01T00:00:00.000Z" })
    );
    updatePlayset.mockResolvedValue(
      playsetRow({
        archived_at: null,
        updated_at: "2027-01-02T00:00:00.000Z",
      })
    );

    const view = await renderPage();

    expect(view.textContent).toContain("Archived");
    expect(view.textContent).toContain(
      "Unarchive this adventure to start a campaign from it."
    );
    const startButton = [...view.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Start campaign"
    ) as HTMLButtonElement | undefined;
    expect(startButton?.disabled).toBe(true);

    await openMoreMenu();
    expect(menuItem("Unarchive")).toBeTruthy();
    expect(menuItem("Archive")).toBeUndefined();
    await clickMenuItem("Unarchive");

    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      archivedAt: null,
    });
    // The restored row's Start campaign is a link again.
    const restored = [...document.body.querySelectorAll("a")].find(
      (a) => a.textContent?.trim() === "Start campaign"
    );
    expect(restored?.getAttribute("href")).toBe(
      "/campaigns/new?adventure=playset-1"
    );
  });

  it("says the adventure was not found when no row stands under the id", async () => {
    getPlaysetRow.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(view.textContent).toContain("Adventure not found");
  });

  it("shows the failure state when the playset read fails", async () => {
    getPlaysetRow.mockRejectedValue(
      new Error("playsets request failed: boom")
    );

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading adventure.");
  });

  it("offers any signed-in user Start campaign in the header, opening the New campaign steps for this adventure (#746)", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const startLink = [...view.querySelectorAll("a")].find(
      (a) =>
        a.getAttribute("aria-label") === "Start campaign" ||
        a.textContent?.trim() === "Start campaign"
    );
    expect(startLink).not.toBeUndefined();
    expect(startLink!.getAttribute("href")).toBe(
      "/campaigns/new?adventure=playset-1"
    );

    await act(async () => {
      startLink!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/campaigns/new?adventure=playset-1"
    );
  });

  it("also offers the creator Start campaign and the More actions menu (#391, #734)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const buttons = [...view.querySelectorAll("button, a")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim()
    );
    expect(buttons).toContain("Start campaign");
    expect(buttons).toContain("More actions");
    expect(buttons).not.toContain("Delete playset");
  });

  it("offers no Start campaign when signed out (#391)", async () => {
    state.auth.uid = "";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const buttons = [...view.querySelectorAll("button, a")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim()
    );
    expect(buttons).not.toContain("Start campaign");
  });

  it("offers the creator Open builder to this playset's builder (#376)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.getAttribute("aria-label") === "Open builder for The Drowned Coast"
    );
    expect(link).not.toBeUndefined();
    expect(link!.getAttribute("href")).toBe("/adventures/playset-1/builder");
    expect(link!.textContent?.trim()).toBe("Open builder");
  });

  it("opens the builder within the app, without a page load", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.getAttribute("aria-label") === "Open builder for The Drowned Coast"
    );
    expect(link).not.toBeUndefined();
    await act(async () => {
      link!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/adventures/playset-1/builder"
    );
  });

  it("returns to the adventures list within the app from a missing adventure's page", async () => {
    getPlaysetRow.mockResolvedValue(undefined);

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.textContent?.trim() === "Adventures"
    );
    expect(link).not.toBeUndefined();
    await act(async () => {
      link!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/adventures"
    );
  });

  it("offers no Open builder to another signed-in user (#376)", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const labels = [...view.querySelectorAll("a")].map((a) =>
      a.getAttribute("aria-label")
    );
    expect(labels).not.toContain("Open builder for The Drowned Coast");
    expect(view.textContent).not.toContain("Open builder");
  });

  it("offers the creator Export in the More actions menu (#385, #734)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    await renderPage();
    await openMoreMenu();

    expect(menuItem("Export")).toBeTruthy();
  });

  it("offers no Export to another signed-in user (#385)", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim()
    );
    expect(buttons).not.toContain("Export playset");
    expect(buttons).not.toContain("More actions");
    expect(view.textContent).not.toContain("Export");
  });

  // The creator's share switch (#829): in the Rules and filters
  // section under the suggested ruleset field, saving on change
  // through the adventure update call.
  const SHARE_LABEL = "Share with other GMs on this server";
  const SHARED_LINE =
    "Other GMs can see this adventure and start campaigns from it, and the campaigns they start can read its book and pictures.";
  const NOT_SHARED_LINE = "Campaigns already started from it keep working.";

  function shareSwitch(view: HTMLElement): HTMLInputElement | null {
    return [...view.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (input) => input.getAttribute("aria-label") === SHARE_LABEL
    ) ?? null;
  }

  async function toggleShareSwitch(view: HTMLElement) {
    const input = shareSwitch(view);
    expect(input).not.toBeNull();
    await act(async () => {
      input!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("shows the creator the share switch off with the already-started line, and turning it on saves shared and shows the other-GMs line (#829)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow({ shared: false }));
    updatePlayset.mockImplementation(
      async (params: Record<string, unknown>) =>
        playsetRow({ ...params, updated_at: "2026-12-20T00:01:00.000Z" })
    );

    const view = await renderPage();

    expect(shareSwitch(view)?.checked).toBe(false);
    expect(view.textContent).toContain(SHARE_LABEL);
    expect(view.textContent).toContain(NOT_SHARED_LINE);
    expect(view.textContent).not.toContain(SHARED_LINE);

    await toggleShareSwitch(view);

    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      shared: true,
    });
    expect(shareSwitch(view)?.checked).toBe(true);
    expect(view.textContent).toContain(SHARED_LINE);
    expect(view.textContent).not.toContain(NOT_SHARED_LINE);

    await toggleShareSwitch(view);

    expect(updatePlayset).toHaveBeenLastCalledWith({
      playsetId: "playset-1",
      shared: false,
    });
    expect(shareSwitch(view)?.checked).toBe(false);
    expect(view.textContent).toContain(NOT_SHARED_LINE);
    expect(view.textContent).not.toContain(SHARED_LINE);
  });

  it("shows no share switch or line to another signed-in user, even on a shared adventure with a suggested ruleset (#829)", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(
      playsetRow({ shared: true, suggested_ruleset_id: "starforged" })
    );

    const view = await renderPage();

    // The other user does see the Rules panel's suggested line, so
    // the switch's absence is its creator-only gating, not the panel.
    expect(view.textContent).toContain("Suggested ruleset: Starforged");
    expect(shareSwitch(view)).toBeNull();
    expect(view.textContent).not.toContain(SHARE_LABEL);
    expect(view.textContent).not.toContain(SHARED_LINE);
    expect(view.textContent).not.toContain(NOT_SHARED_LINE);
  });

  it("turns the share switch back with the generic message when the save fails (#829)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow({ shared: false }));
    updatePlayset.mockRejectedValue(
      new Error("playsets request failed: secret detail")
    );

    const view = await renderPage();
    await toggleShareSwitch(view);

    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      shared: true,
    });
    expect(shareSwitch(view)?.checked).toBe(false);
    expect(view.textContent).toMatch(
      /Failed to update adventure\. \(ref: [A-Z0-9]{6}\)/
    );
    expect(view.textContent).not.toContain("secret detail");
    expect(view.textContent).toContain(NOT_SHARED_LINE);
  });
});

// The plot step section left the adventure page (#838): its Story
// section shows chapters of scenes instead. The plot step data and
// calls stay until the read-only ticket, but the component that
// rendered them is gone and nothing may name it again -- a
// re-introduction would import it or render it as a JSX element,
// which these checks catch.
describe("the adventure page's plot step section stays gone (#838)", () => {
  // vitest shims __dirname in both its node and jsdom environments.
  const pageDir = join(__dirname, "..");
  const srcRoot = join(pageDir, "..", "..", "..");
  const e2eRoot = join(srcRoot, "..", "e2e");
  const thisFile = join(__dirname, "PlaysetPage.test.tsx");

  const plotStepsFile = join(pageDir, "PlaysetPlotSteps.tsx");
  const plottedStepsSpec = join(e2eRoot, "playset-plot-steps.spec.ts");
  // Matches the component's own name, not the plot step API's
  // (listPlaysetPlotSteps, reorderPlaysetPlotSteps), whose names carry
  // the same letters after their leading verb.
  const forbiddenPattern = /(?:^|[^a-zA-Z])PlaysetPlotSteps/;

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        return sourceFiles(path);
      }
      return /\.(ts|tsx)$/.test(entry) ? [path] : [];
    });
  }

  it("has no PlaysetPlotSteps component file", () => {
    expect(existsSync(plotStepsFile)).toBe(false);
  });

  it("has no plot step browser spec", () => {
    expect(existsSync(plottedStepsSpec)).toBe(false);
  });

  it("is neither imported nor rendered anywhere else in src or e2e", () => {
    const offenders = [...sourceFiles(srcRoot), ...sourceFiles(e2eRoot)]
      .filter((file) => file !== thisFile)
      .filter((file) => forbiddenPattern.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
