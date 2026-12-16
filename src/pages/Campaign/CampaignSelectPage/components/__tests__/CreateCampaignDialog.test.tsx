/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listRulesets = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));
vi.mock("data/rulesetCatalogue", () => ({
  list: listRulesets,
}));
vi.mock("components/features/campaigns/CampaignTypeChooser", () => ({
  CampaignTypeChooser: () => null,
}));

type TestState = {
  campaigns: { createCampaign: (label: string, type: string, rulesetId: string) => Promise<string> };
};

const state: TestState = {
  campaigns: { createCampaign: vi.fn(async () => "campaign-1") },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { CreateCampaignDialog } from "../CreateCampaignDialog";

const theme = createTheme();

describe("CreateCampaignDialog", () => {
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
          <CreateCampaignDialog open handleClose={() => {}} />
        </ThemeProvider>
      );
    });
    // Let the catalogue list promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function createButton(): HTMLButtonElement | undefined {
    return Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Create"
    ) as HTMLButtonElement | undefined;
  }

  it("shows an error and disables Create when the ruleset catalogue read fails", async () => {
    listRulesets.mockRejectedValue(new Error("rulesets request failed: boom"));

    await renderDialog();

    expect(listRulesets).toHaveBeenCalled();
    expect(document.body.textContent).toContain("Error loading your rulesets.");
    expect(createButton()?.disabled).toBe(true);
  });

  it("disables Create until the ruleset catalogue settles, then enables it", async () => {
    let resolveList: (entries: unknown[]) => void = () => {};
    listRulesets.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve as (entries: unknown[]) => void;
      })
    );

    await renderDialog();

    expect(createButton()?.disabled).toBe(true);

    await act(async () => {
      resolveList([
        {
          id: "classic",
          name: "Ironsworn",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
      ]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(createButton()?.disabled).toBe(false);
  });

  it("offers the catalogue rulesets and an enabled Create when the read succeeds", async () => {
    listRulesets.mockResolvedValue([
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
    ]);

    await renderDialog();

    expect(document.body.textContent).not.toContain(
      "Error loading your rulesets."
    );
    expect(createButton()?.disabled).toBe(false);
  });
});
