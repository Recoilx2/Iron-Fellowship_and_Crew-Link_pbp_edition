/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listRulesets = vi.hoisted(() => vi.fn());
const loadRuleset = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", () => ({
  useNavigate: () => navigate,
}));
vi.mock("data/rulesetCatalogue", () => ({
  list: listRulesets,
  load: loadRuleset,
}));

type TestState = {
  appState: {
    screenReaderAnnouncement?: string;
    screenReaderAnnouncementId?: number;
  };
  auth: { uid: string };
  homebrew: {
    createExpansion: (
      expansion: Record<string, unknown>,
    ) => Promise<string>;
  };
};

const createExpansion = vi.fn(async () => "new-collection");
const state: TestState = {
  appState: {},
  auth: { uid: "user-1" },
  homebrew: { createExpansion },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { CreateExpansionDialog } from "../CreateExpansionDialog";

const theme = createTheme();

describe("CreateExpansionDialog (#304)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function renderDialog() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CreateExpansionDialog open onClose={() => {}} ids={[]} />
        </ThemeProvider>,
      );
    });
    // Let the catalogue list promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  function createButton(): HTMLButtonElement | undefined {
    return Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Create Expansion",
    ) as HTMLButtonElement | undefined;
  }

  function typeCollectionName(value: string) {
    const label = Array.from(document.querySelectorAll("label")).find(
      (entry) => entry.textContent?.includes("Collection Name"),
    );
    const input = label?.htmlFor
      ? document.getElementById(label.htmlFor)
      : undefined;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    act(() => {
      setter?.call(input, value);
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  async function pickRuleset(name: string) {
    const select = document.querySelector("[aria-haspopup='listbox']");
    act(() => {
      select?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const option = Array.from(
      document.querySelectorAll("[role='option'], [role='menuitem']"),
    ).find((entry) => entry.textContent?.trim() === name);
    expect(option).toBeDefined();
    act(() => {
      option?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("stores the picked ruleset's Datasworn id in the new collection", async () => {
    // The catalogue id is not the package's Datasworn id (#272): a
    // copied ruleset's entry carries an id of its own, while the
    // collection files the Datasworn id its expansion declares. The
    // picker starts on classic, so picking Starforged through the
    // picker itself (not the fallback) is what stores starforged.
    listRulesets.mockResolvedValue([
      {
        id: "classic-catalogue-id",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
      {
        id: "starforged-catalogue-id",
        name: "Starforged",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ]);
    loadRuleset.mockImplementation(async (id: string) =>
      id === "starforged-catalogue-id"
        ? {
            id,
            name: "Starforged",
            package: { _id: "starforged", title: "Starforged" },
            settings: {},
          }
        : {
            id,
            name: "Ironsworn",
            package: {
              _id: "classic-catalogue-id",
              title: "Ironsworn",
            },
            settings: {},
          },
    );

    await renderDialog();
    await pickRuleset("Starforged");
    typeCollectionName("Frontier Homebrew");

    await act(async () => {
      createButton()?.click();
    });
    // Let the picked ruleset's load and the create promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(loadRuleset).toHaveBeenCalledWith("starforged-catalogue-id");
    expect(createExpansion).toHaveBeenCalledTimes(1);
    expect(createExpansion).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Frontier Homebrew",
        rulesetId: "starforged",
        creator: "user-1",
      }),
    );
    expect(navigate).toHaveBeenCalledWith(
      expect.stringContaining("new-collection"),
    );
  });

  it("stores a picked user ruleset's Datasworn id, which its editor resolves back to the row", async () => {
    // A user ruleset's catalogue id is its row's generated id (#272),
    // while the collection files the package's Datasworn id (#299):
    // the editor resolves that filed id back to this row in the
    // catalogue load (#304 review round 1), so the pick made here is
    // the start of that chain.
    listRulesets.mockResolvedValue([
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
      {
        id: "user-row-id",
        name: "My Ruleset",
        source: "user",
        hasRow: true,
        creator: "user-1",
      },
    ]);
    loadRuleset.mockImplementation(async (id: string) => ({
      id,
      name: id === "user-row-id" ? "My Ruleset" : "Ironsworn",
      package: {
        _id: id === "user-row-id" ? "mine" : "classic",
        title: id === "user-row-id" ? "My Ruleset" : "Ironsworn",
      },
      settings: {},
    }));

    await renderDialog();
    await pickRuleset("My Ruleset");
    typeCollectionName("Mine Homebrew");

    await act(async () => {
      createButton()?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(loadRuleset).toHaveBeenCalledWith("user-row-id");
    expect(createExpansion).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Mine Homebrew", rulesetId: "mine" }),
    );
  });

  it("disables Create Expansion until the ruleset catalogue settles", async () => {
    listRulesets.mockReturnValue(new Promise(() => {}));

    await renderDialog();

    expect(createButton()?.disabled).toBe(true);
  });

  it("shows an error and creates nothing when loading the picked ruleset fails", async () => {
    listRulesets.mockResolvedValue([
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ]);
    loadRuleset.mockRejectedValue(
      new Error("rulesets request failed: boom"),
    );

    await renderDialog();
    typeCollectionName("Frontier Homebrew");

    await act(async () => {
      createButton()?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(loadRuleset).toHaveBeenCalledWith("classic");
    expect(createExpansion).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "Failed to create the expansion. Please try again.",
    );
    expect(createButton()?.disabled).toBe(false);
  });

  it("shows an error and disables Create Expansion when the ruleset catalogue read fails", async () => {
    listRulesets.mockRejectedValue(new Error("rulesets request failed: boom"));

    await renderDialog();

    expect(listRulesets).toHaveBeenCalled();
    expect(document.body.textContent).toContain("Error loading your rulesets.");
    expect(createButton()?.disabled).toBe(true);
  });
});
