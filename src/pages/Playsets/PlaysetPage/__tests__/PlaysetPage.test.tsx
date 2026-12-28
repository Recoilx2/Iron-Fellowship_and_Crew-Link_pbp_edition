/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const listPlaysetPlotSteps = vi.hoisted(() =>
  vi.fn().mockResolvedValue([])
);
const deletePlaysetPlotStep = vi.hoisted(() => vi.fn());
const reorderPlaysetPlotSteps = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined)
);
const navigate = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());
// The playset the mocked route stands on: a test may move it while
// the page stays mounted to prove a late save for the old playset
// cannot land on the new one (#988).
const currentPlaysetId = vi.hoisted(() => ({ value: "playset-1" }));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ playsetId: currentPlaysetId.value }),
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
vi.mock("api-calls/playsets/playsetPlotSteps", () => ({
  listPlaysetPlotSteps,
  deletePlaysetPlotStep,
  reorderPlaysetPlotSteps,
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => confirm,
}));
// The create-campaign dialog is a boundary here (#391): this suite proves
// the playset page offers it the playset, the dialog's own suite proves
// what its Create does with one.
vi.mock(
  "pages/Campaign/CampaignSelectPage/components/CreateCampaignDialog",
  () => ({
    CreateCampaignDialog: (props: { open: boolean; playsetId?: string }) =>
      props.open ? (
        <div>Create-campaign dialog for {props.playsetId}</div>
      ) : null,
  })
);
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: { label?: string; actions?: React.ReactNode }) => (
    <div>
      <h1>{props.label}</h1>
      {props.actions}
    </div>
  ),
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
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
    name: "My Playset",
    creator: "me",
    description: "A starter world.",
    introduction: "Welcome to the opening.",
    content_filter: {},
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
    listPlaysetPlotSteps.mockResolvedValue([]);
    reorderPlaysetPlotSteps.mockResolvedValue(undefined);
    state.auth.uid = "me";
    currentPlaysetId.value = "playset-1";
    confirm.mockResolvedValue(undefined);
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
    return <div data-testid="location">{location.pathname}</div>;
  }

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  function pageElement() {
    return (
      <ThemeProvider theme={theme}>
        <MemoryRouter>
          <PlaysetPage />
          <LocationProbe />
        </MemoryRouter>
      </ThemeProvider>
    );
  }

  async function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(pageElement());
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

  function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
    const proto =
      textarea.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("shows the creator the name, description and introduction editors and a delete action", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    expect(getPlaysetRow).toHaveBeenCalledWith({ playsetId: "playset-1" });
    expect(
      (fieldByLabel(view, "Playset name") as HTMLInputElement | null)?.value
    ).toBe("My Playset");
    expect(fieldByLabel(view, "Description")).not.toBeNull();
    expect(
      view.querySelector("textarea[aria-label='Introduction']")
    ).not.toBeNull();
    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent
    );
    expect(buttons).toContain("Delete playset");
  });

  it("saves the creator's introduction, name and description edits on blur", async () => {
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

    const name = fieldByLabel(view, "Playset name") as HTMLInputElement | null;
    expect(name).not.toBeNull();
    await act(async () => {
      setTextareaValue(name as unknown as HTMLTextAreaElement, "Renamed Playset");
      name!.dispatchEvent(new Event("focusout", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      name: "Renamed Playset",
    });

    const description = fieldByLabel(
      view,
      "Description"
    ) as HTMLTextAreaElement | null;
    expect(description).not.toBeNull();
    await act(async () => {
      setTextareaValue(description!, "A new description.");
      description!.dispatchEvent(new Event("focusout", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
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

    // Two edits in quick succession, neither save answered yet.
    const description = fieldByLabel(
      view,
      "Description"
    ) as HTMLTextAreaElement | null;
    expect(description).not.toBeNull();
    await act(async () => {
      setTextareaValue(description!, "A new description.");
      description!.dispatchEvent(new Event("focusout", { bubbles: true }));
    });
    const name = fieldByLabel(view, "Playset name") as HTMLInputElement | null;
    expect(name).not.toBeNull();
    await act(async () => {
      setTextareaValue(name as unknown as HTMLTextAreaElement, "Renamed Playset");
      name!.dispatchEvent(new Event("focusout", { bubbles: true }));
    });
    expect(updatePlayset).toHaveBeenCalledTimes(2);

    // The later save (the name) answers first, then the earlier one
    // (the description) arrives last.
    await act(async () => {
      secondSave.resolve(
        playsetRow({
          name: "Renamed Playset",
          description: "A new description.",
          updated_at: "2026-12-20T00:02:00.000Z",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      firstSave.resolve(
        playsetRow({
          description: "A new description.",
          updated_at: "2026-12-20T00:01:00.000Z",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The page keeps the later save's row: the new name still shows.
    const nameAfter = fieldByLabel(view, "Playset name") as HTMLInputElement | null;
    expect(nameAfter?.value).toBe("Renamed Playset");
  });

  it("drops a save that answers after the page moves to another playset (#988)", async () => {
    const pendingSave = deferred<unknown>();
    getPlaysetRow.mockImplementation(
      async (params: Record<string, unknown>) =>
        params.playsetId === "playset-2"
          ? playsetRow({
              id: "playset-2",
              name: "Second Playset",
              description: "The second playset's description.",
              introduction: "The second playset's opening.",
            })
          : playsetRow()
    );
    updatePlayset.mockImplementationOnce(() => pendingSave.promise);

    const view = await renderPage();

    // An edit on the first playset starts a save that has not answered.
    const description = fieldByLabel(
      view,
      "Description"
    ) as HTMLTextAreaElement | null;
    expect(description).not.toBeNull();
    await act(async () => {
      setTextareaValue(description!, "A new description.");
      description!.dispatchEvent(new Event("focusout", { bubbles: true }));
    });
    expect(updatePlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      description: "A new description.",
    });

    // The page moves to another playset before that save answers.
    currentPlaysetId.value = "playset-2";
    act(() => {
      root?.render(pageElement());
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const nameOnSecond = fieldByLabel(
      view,
      "Playset name"
    ) as HTMLInputElement | null;
    expect(nameOnSecond?.value).toBe("Second Playset");

    // The first playset's save finally answers: its row must not
    // replace the second playset now on the page.
    await act(async () => {
      pendingSave.resolve(
        playsetRow({
          description: "A new description.",
          updated_at: "2026-12-20T00:01:00.000Z",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const nameAfter = fieldByLabel(
      view,
      "Playset name"
    ) as HTMLInputElement | null;
    expect(nameAfter?.value).toBe("Second Playset");
    expect(view.textContent).not.toContain("My Playset");
  });

  it("restores the saved name when the name field is left blank, saving nothing", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const name = fieldByLabel(view, "Playset name") as HTMLInputElement | null;
    expect(name).not.toBeNull();
    await act(async () => {
      setTextareaValue(name as unknown as HTMLTextAreaElement, "   ");
      name!.dispatchEvent(new Event("focusout", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(updatePlayset).not.toHaveBeenCalled();
    const nameAfter = fieldByLabel(view, "Playset name") as HTMLInputElement | null;
    expect(nameAfter?.value).toBe("My Playset");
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

    expect(view.textContent).toContain("My Playset");
    expect(view.textContent).toContain("A starter world.");
    expect(view.textContent).toContain("Welcome to the opening.");
    expect(fieldByLabel(view, "Playset name")).toBeNull();
    expect(fieldByLabel(view, "Description")).toBeNull();
    expect(
      view.querySelector("textarea[aria-label='Introduction']")
    ).toBeNull();
    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent
    );
    expect(buttons).not.toContain("Delete playset");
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
    expect(listPlaysetPlotSteps).not.toHaveBeenCalled();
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
          image_filenames: [],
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
    expect(view.textContent).toContain("Not shared with players");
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
          image_filenames: [],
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
    expect(view.textContent).toContain("Not shared with players");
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
    expect(view.textContent).toContain("Not shared with players");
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

  it("shows the creator the Plot steps section in order, moves the third step to first, and deletes a step from it", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    const step = (
      id: string,
      title: string,
      sortOrder: number,
      extra: Record<string, unknown> = {}
    ) => ({
      id,
      playset_id: "playset-1",
      title,
      summary: `${title} summary`,
      details: "",
      sort_order: sortOrder,
      done: false,
      created_at: "2026-12-20T00:00:00.000Z",
      updated_at: "2026-12-20T00:00:00.000Z",
      ...extra,
    });
    listPlaysetPlotSteps.mockResolvedValue([
      step("step-1", "The tide floods", 0, {
        details: "Miri knows a way up to the lighthouse.",
      }),
      step("step-2", "The lights go out", 1),
      step("step-3", "Miri's confession", 2),
    ]);
    deletePlaysetPlotStep.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(listPlaysetPlotSteps).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(view.textContent).toContain("Plot steps");
    expect(view.textContent).toContain("The tide floods summary");
    // The GM-only details show to the creator under their heading.
    expect(view.textContent).toContain("GM details");
    expect(view.textContent).toContain(
      "Miri knows a way up to the lighthouse."
    );

    const clickByLabel = async (label: string) => {
      const button = [...view.querySelectorAll("button")].find(
        (b) => b.getAttribute("aria-label") === label
      );
      expect(button).not.toBeUndefined();
      await act(async () => {
        button!.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    // Move the third step up twice: after the first move it stands
    // second, after the second it stands first.
    await clickByLabel("Move Miri's confession up");
    expect(reorderPlaysetPlotSteps).toHaveBeenLastCalledWith({
      playsetId: "playset-1",
      orderedPlotStepIds: ["step-1", "step-3", "step-2"],
    });
    await clickByLabel("Move Miri's confession up");
    expect(reorderPlaysetPlotSteps).toHaveBeenLastCalledWith({
      playsetId: "playset-1",
      orderedPlotStepIds: ["step-3", "step-1", "step-2"],
    });
    const titles = [...view.querySelectorAll("h3")].map((h) => h.textContent);
    expect(titles.indexOf("Miri's confession")).toBeLessThan(
      titles.indexOf("The tide floods")
    );

    await clickByLabel("Delete plot step The tide floods");
    expect(deletePlaysetPlotStep).toHaveBeenCalledWith({
      plotStepId: "step-1",
    });
    expect(view.textContent).not.toContain("The tide floods");
    expect(view.textContent).toContain("Miri's confession");
  });

  it("deletes the playset for its creator after confirmation and returns to the playsets list", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());
    deletePlayset.mockResolvedValue(undefined);

    const view = await renderPage();
    const deleteButton = [...view.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Delete playset"
    );
    expect(deleteButton).not.toBeUndefined();

    await act(async () => {
      deleteButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deletePlayset).toHaveBeenCalledWith({ playsetId: "playset-1" });
    expect(navigate).toHaveBeenCalledWith("/playsets");
  });

  it("says the playset was not found when no row stands under the id", async () => {
    getPlaysetRow.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(view.textContent).toContain("Playset not found");
  });

  it("shows the failure state when the playset read fails", async () => {
    getPlaysetRow.mockRejectedValue(
      new Error("playsets request failed: boom")
    );

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading playset.");
  });

  it("offers any signed-in user Start campaign in the header, opening the create-campaign form for this playset (#391)", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const startButton = [...view.querySelectorAll("button")].find(
      (b) =>
        b.getAttribute("aria-label") === "Start campaign" ||
        b.textContent?.trim() === "Start campaign"
    );
    expect(startButton).not.toBeUndefined();
    expect(view.textContent).not.toContain(
      "Create-campaign dialog for playset-1"
    );

    await act(async () => {
      startButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.textContent).toContain(
      "Create-campaign dialog for playset-1"
    );
  });

  it("also offers the creator Start campaign alongside Delete (#391)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim()
    );
    expect(buttons).toContain("Start campaign");
    expect(buttons).toContain("Delete playset");
  });

  it("offers no Start campaign when signed out (#391)", async () => {
    state.auth.uid = "";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim()
    );
    expect(buttons).not.toContain("Start campaign");
  });

  it("offers the creator Open builder to this playset's builder (#376)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.getAttribute("aria-label") === "Open builder for My Playset"
    );
    expect(link).not.toBeUndefined();
    expect(link!.getAttribute("href")).toBe("/playsets/playset-1/builder");
    expect(link!.textContent?.trim()).toBe("Open builder");
  });

  it("opens the builder within the app, without a page load", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.getAttribute("aria-label") === "Open builder for My Playset"
    );
    expect(link).not.toBeUndefined();
    await act(async () => {
      link!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/playsets/playset-1/builder"
    );
  });

  it("returns to the playsets list within the app from a missing playset's page", async () => {
    getPlaysetRow.mockResolvedValue(undefined);

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.textContent?.trim() === "Playsets"
    );
    expect(link).not.toBeUndefined();
    await act(async () => {
      link!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/playsets"
    );
  });

  it("offers no Open builder to another signed-in user (#376)", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const labels = [...view.querySelectorAll("a")].map((a) =>
      a.getAttribute("aria-label")
    );
    expect(labels).not.toContain("Open builder for My Playset");
    expect(view.textContent).not.toContain("Open builder");
  });

  it("offers the creator Export in the header (#385)", async () => {
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim()
    );
    expect(buttons).toContain("Export playset");
  });

  it("offers no Export to another signed-in user (#385)", async () => {
    state.auth.uid = "someone-else";
    getPlaysetRow.mockResolvedValue(playsetRow());

    const view = await renderPage();

    const buttons = [...view.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim()
    );
    expect(buttons).not.toContain("Export playset");
    expect(view.textContent).not.toContain("Export");
  });
});
