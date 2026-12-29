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
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
}));

type TestState = {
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
    name: "My Playset",
    creator: "me",
    description: "",
    introduction: "",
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
      playsetRow({ id: "own-1", name: "Own Playset", description: "Mine." }),
      playsetRow({
        id: "other-1",
        name: "Other Playset",
        creator: "other-id",
      }),
      playsetRow({ id: "orphan-1", name: "Orphan Playset", creator: null }),
      playsetRow({
        id: "unknown-1",
        name: "Unknown Creator Playset",
        creator: "unknown-id",
      }),
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain("Own Playset");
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
        name: "Loading Creator Playset",
        creator: "loading-id",
      }),
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain("Loading Creator Playset");
    expect(view.textContent).not.toContain("creator unknown");
    expect(view.textContent).not.toContain("by ");
  });

  it("creates a playset from the name and reloads the list", async () => {
    listPlaysets.mockResolvedValueOnce([]);
    listPlaysets.mockResolvedValue([
      playsetRow({ id: "new-1", name: "Brand New Playset" }),
    ]);
    createPlayset.mockResolvedValue(playsetRow({ id: "new-1", name: "Brand New Playset" }));

    const view = await renderPage();
    expect(view.textContent).toContain("No playsets found.");

    const input = view.querySelector("input");
    expect(input).not.toBeNull();
    const valueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set;
    await act(async () => {
      valueSetter?.call(input, "Brand New Playset");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const form = view.querySelector("form");
    expect(form).not.toBeNull();
    await act(async () => {
      form?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(createPlayset).toHaveBeenCalledWith({
      name: "Brand New Playset",
    });
    expect(listPlaysets).toHaveBeenCalledTimes(2);
    expect(view.textContent).toContain("Brand New Playset");
  });

  it("shows the failure state when the playsets read fails", async () => {
    listPlaysets.mockRejectedValue(new Error("playsets request failed: boom"));

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading playsets.");
    expect(view.textContent).not.toContain("No playsets found.");
  });

  it("opens a playset's page within the app from its name", async () => {
    listPlaysets.mockResolvedValue([
      playsetRow({ id: "playset-1", name: "My Playset" }),
    ]);

    const view = await renderPage();

    const link = [...view.querySelectorAll("a")].find(
      (a) => a.textContent?.trim() === "My Playset"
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
