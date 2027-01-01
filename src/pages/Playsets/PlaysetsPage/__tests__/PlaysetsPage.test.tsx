/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter, useLocation } from "react-router-dom";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listPlaysets = vi.hoisted(() => vi.fn());
const createPlayset = vi.hoisted(() => vi.fn());

vi.mock("api-calls/playsets/listPlaysets", () => ({
  listPlaysets,
}));
vi.mock("api-calls/playsets/createPlayset", () => ({
  createPlayset,
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: {
    label?: string;
    subLabel?: string;
    actions?: React.ReactNode;
    children?: React.ReactNode;
  }) => (
    <div>
      {props.label && <h1>{props.label}</h1>}
      {props.subLabel && <p>{props.subLabel}</p>}
      {props.actions}
      {props.children}
    </div>
  ),
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: {
    setup?: boolean;
    children?: React.ReactNode;
  }) => <div data-setup={String(Boolean(props.setup))}>{props.children}</div>,
}));

type TestState = {
  appState: {
    screenReaderAnnouncement?: string;
    screenReaderAnnouncementId: number;
  };
  auth: { uid: string };
  users: {
    userMap: Record<
      string,
      { loading?: boolean; doc?: { displayName: string } }
    >;
    loadUserDocuments: (ids: string[]) => void;
  };
};

const state: TestState = {
  appState: { screenReaderAnnouncementId: 0 },
  auth: { uid: "me" },
  users: { userMap: {}, loadUserDocuments: () => {} },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { PlaysetsPage } from "../PlaysetsPage";

const theme = createTheme();

function playsetRow(overrides: Record<string, unknown>) {
  return {
    id: "playset-1",
    name: "My Adventure",
    creator: "me",
    description: "",
    introduction: "",
    archived_at: null,
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

describe("PlaysetsPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
    state.users.userMap = {};
    state.users.loadUserDocuments = () => {};
  });

  // The memory router's own address, so a test can prove a link moves
  // within the app (this address changes) rather than loading a page
  // (it would not).
  function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location">{location.pathname}</div>;
  }

  async function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <PlaysetsPage />
            <LocationProbe />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    // Let the playsets list promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  it("lists every playset with its description and creator, and asks for the creators' documents", async () => {
    const loadUserDocuments = vi.fn(() => {});
    state.users.loadUserDocuments = loadUserDocuments;
    state.users.userMap = {
      me: { doc: { displayName: "Me Myself" } },
      "other-id": { doc: { displayName: "Ada Other" } },
      "unknown-id": { loading: false },
    };
    listPlaysets.mockResolvedValue([
      playsetRow({
        id: "own-1",
        name: "Own Adventure",
        description: "Mine.",
      }),
      playsetRow({
        id: "other-1",
        name: "Other Adventure",
        creator: "other-id",
      }),
      playsetRow({ id: "orphan-1", name: "Orphan Adventure", creator: null }),
      playsetRow({
        id: "unknown-1",
        name: "Unknown Creator Adventure",
        creator: "unknown-id",
      }),
    ]);

    const view = await renderPage();

    expect(view.querySelector("h1")?.textContent).toBe("Adventures");
    expect(view.textContent).toContain(
      "An adventure holds the people, places, lore and tables a campaign starts from."
    );
    const buttonTexts = [...view.querySelectorAll("button")].map((button) =>
      button.textContent?.trim()
    );
    expect(buttonTexts).toContain("New adventure");
    expect(buttonTexts).toContain("Import adventure");
    expect(view.querySelector("[data-setup='true']")).not.toBeNull();
    expect(view.textContent?.toLowerCase()).not.toContain("playset");

    expect(view.textContent).toContain("Own Adventure");
    expect(view.textContent).toContain("Mine.");
    expect(view.textContent).toContain("by Me Myself");
    expect(view.textContent).toContain("by Ada Other");
    expect(view.textContent).toContain("creator removed");
    expect(view.textContent).toContain("creator unknown");
    expect(loadUserDocuments).toHaveBeenCalledWith([
      "me",
      "other-id",
      "unknown-id",
    ]);
  });

  it("shows no creator label while the creator's profile is still loading", async () => {
    state.users.userMap = {
      "loading-id": { loading: true },
    };
    listPlaysets.mockResolvedValue([
      playsetRow({
        id: "loading-1",
        name: "Loading Creator Adventure",
        creator: "loading-id",
      }),
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain("Loading Creator Adventure");
    expect(view.textContent).not.toContain("creator unknown");
    expect(view.textContent).not.toContain("by ");
  });

  it("opens the new adventure dialog from the empty state, creates from the name and lands on the new adventure's page", async () => {
    listPlaysets.mockResolvedValue([]);
    createPlayset.mockResolvedValue(
      playsetRow({ id: "new-1", name: "The Drowned Coast" })
    );

    const view = await renderPage();
    expect(view.textContent).toContain(
      "Your first adventure will hold the people, places, lore and tables a campaign starts from."
    );
    expect(view.textContent?.toLowerCase()).not.toContain("playset");

    const newAdventureButtons = [...view.querySelectorAll("button")].filter(
      (button) => button.textContent?.trim() === "New adventure"
    );
    // The page's main action and the empty state's offer.
    expect(newAdventureButtons.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      // The empty state's own offer is the later button in the page.
      newAdventureButtons[newAdventureButtons.length - 1].dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The dialog portals out of the page container.
    const dialog = document.body.querySelector("[role='dialog']");
    expect(dialog?.textContent).toContain("New adventure");
    const input = dialog?.querySelector("input");
    expect(input).not.toBeNull();
    const valueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set;
    await act(async () => {
      valueSetter?.call(input, "The Drowned Coast");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const form = dialog?.querySelector("form");
    expect(form).not.toBeNull();
    await act(async () => {
      form?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(createPlayset).toHaveBeenCalledWith({
      name: "The Drowned Coast",
    });
    expect(listPlaysets).toHaveBeenCalledTimes(1);
    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/adventures/new-1"
    );
  });

  it("shows the failure state when the playsets read fails", async () => {
    listPlaysets.mockRejectedValue(new Error("playsets request failed: boom"));

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading adventures.");
    expect(view.textContent).not.toContain(
      "Your first adventure will hold"
    );
    expect(view.textContent?.toLowerCase()).not.toContain("playset");
  });

  it("Import adventure opens the picker on click and on Enter", async () => {
    listPlaysets.mockResolvedValue([playsetRow({})]);

    const view = await renderPage();

    const fileInput = view.querySelector<HTMLInputElement>(
      "input[aria-label='Import adventure file']"
    );
    expect(fileInput).not.toBeNull();
    const inputClick = vi.spyOn(fileInput!, "click");

    const importButton = [...view.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Import adventure"
    );
    expect(importButton).not.toBeUndefined();
    await act(async () => {
      importButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(inputClick).toHaveBeenCalledTimes(1);

    const zone = view.querySelector("[data-testid='drop-target-zone']");
    expect(zone).not.toBeNull();
    await act(async () => {
      zone!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(inputClick).toHaveBeenCalledTimes(2);
  });

  it("keeps the dialog open with a generic ref failure when creating fails", async () => {
    listPlaysets.mockResolvedValue([]);
    createPlayset.mockRejectedValue(new Error("create failed: boom"));

    const view = await renderPage();

    const newButton = [...view.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "New adventure"
    );
    await act(async () => {
      newButton!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const dialog = document.body.querySelector("[role='dialog']");
    const input = dialog?.querySelector("input");
    const valueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set;
    await act(async () => {
      valueSetter?.call(input, "The Drowned Coast");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await act(async () => {
      dialog
        ?.querySelector("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true })
        );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(createPlayset).toHaveBeenCalledWith({
      name: "The Drowned Coast",
    });
    expect(document.body.querySelector("[role='dialog']")).not.toBeNull();
    expect(document.body.textContent).toContain(
      "Failed to create adventure. (ref:"
    );
    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/"
    );
  });

  it("hides archived adventures until Show archived is on, then lists them with the Archived chip (#833)", async () => {
    const all = [
      playsetRow({ id: "live-1", name: "Live Adventure" }),
      // The archived adventure's name carries no "Archived", so the chip
      // below is the chip and not the title (#833).
      playsetRow({
        id: "archived-1",
        name: "Old Ledger",
        archived_at: "2027-01-01T00:00:00.000Z",
      }),
    ];
    // The fake boundary honours the list call's query choice (#833).
    listPlaysets.mockImplementation(
      async (options?: { includeArchived?: boolean }) =>
        options?.includeArchived
          ? all
          : all.filter((row) => !row.archived_at)
    );

    const view = await renderPage();

    expect(listPlaysets).toHaveBeenCalledWith({ includeArchived: false });
    expect(view.textContent).toContain("Live Adventure");
    expect(view.textContent).not.toContain("Old Ledger");

    const toggle = view.querySelector<HTMLInputElement>(
      "input[type='checkbox']"
    );
    expect(toggle).not.toBeNull();
    await act(async () => {
      toggle!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(listPlaysets).toHaveBeenCalledWith({ includeArchived: true });
    expect(view.textContent).toContain("Old Ledger");
    const chips = [...view.querySelectorAll(".MuiChip-label")].map((chip) =>
      chip.textContent?.trim()
    );
    expect(chips).toContain("Archived");
  });

  it("opens a playset's page within the app from its name", async () => {
    listPlaysets.mockResolvedValue([
      playsetRow({ id: "playset-1", name: "My Adventure" }),
    ]);

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.textContent?.trim() === "My Adventure"
    );
    expect(link).not.toBeUndefined();
    await act(async () => {
      link!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.querySelector("[data-testid='location']")?.textContent).toBe(
      "/adventures/playset-1"
    );
  });
});
