/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listRulesets = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
const startFromPlayset = vi.hoisted(() => vi.fn());
const copyPlaysetStartImages = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", () => ({
  useNavigate: () => navigate,
}));
vi.mock("api-calls/playsets/startFromPlayset", () => ({
  startFromPlayset,
}));
vi.mock("api-calls/playsets/copyPlaysetStartImages", () => ({
  copyPlaysetStartImages,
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

  async function renderDialog(playsetId?: string, onClose?: () => void) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CreateCampaignDialog
            open
            handleClose={onClose ?? (() => {})}
            playsetId={playsetId}
          />
        </ThemeProvider>
      );
    });
    // Let the catalogue list promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function fillCampaignName(name: string) {
    const nameLabel = [...document.querySelectorAll("label")].find(
      (label) => label.textContent === "Campaign Name"
    );
    const nameField = nameLabel?.htmlFor
      ? document.querySelector<HTMLInputElement>(`[id='${nameLabel.htmlFor}']`)
      : null;
    expect(nameField).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set;
      setter?.call(nameField, name);
      nameField!.dispatchEvent(new Event("input", { bubbles: true }));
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

  it("starts a campaign from a playset (#391) instead of creating an empty one, and lands on the new campaign", async () => {
    listRulesets.mockResolvedValue([
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ]);
    startFromPlayset.mockResolvedValue({
      campaignId: "campaign-from-playset",
      worldId: "world-from-playset",
      playsetStartId: "start-1",
      imageCopies: [
        {
          sourcePath: "playset-1/location-1/map.png",
          targetPath: "world-from-playset/location-copy-1/map.png",
        },
      ],
    });
    copyPlaysetStartImages.mockResolvedValue({
      failedCopies: [],
      completed: true,
    });

    await renderDialog("playset-1");
    await fillCampaignName("Harbour Campaign");

    await act(async () => {
      createButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(startFromPlayset).toHaveBeenCalledWith({
      playsetId: "playset-1",
      campaignName: "Harbour Campaign",
      campaignType: "guided",
      rulesetId: "classic",
    });
    expect(copyPlaysetStartImages).toHaveBeenCalledWith({
      playsetStartId: "start-1",
      imageCopies: [
        {
          sourcePath: "playset-1/location-1/map.png",
          targetPath: "world-from-playset/location-copy-1/map.png",
        },
      ],
    });
    expect(state.campaigns.createCampaign).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/campaigns/campaign-from-playset");
  });

  it("names the images that did not copy and retries only those before landing on the campaign (#373)", async () => {
    listRulesets.mockResolvedValue([
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ]);
    const portraitCopy = {
      sourcePath: "playset-1/npc-1/portrait.png",
      targetPath: "world-from-playset/npc-copy-1/portrait.png",
    };
    startFromPlayset.mockResolvedValue({
      campaignId: "campaign-from-playset",
      worldId: "world-from-playset",
      playsetStartId: "start-1",
      imageCopies: [portraitCopy],
    });
    copyPlaysetStartImages
      .mockResolvedValueOnce({ failedCopies: [portraitCopy], completed: false })
      .mockResolvedValue({ failedCopies: [], completed: true });

    await renderDialog("playset-1");
    await fillCampaignName("Harbour Campaign");

    await act(async () => {
      createButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The GM stays in the form, told which image is missing, with a
    // Retry that offers only that copy again. Cancel is unavailable
    // while the copy is incomplete, so the started campaign cannot
    // be abandoned with its grant still open and no way back (#373
    // review).
    expect(navigate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("portrait.png");
    const cancelButton = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Cancel"
    ) as HTMLButtonElement | undefined;
    expect(cancelButton?.disabled).toBe(true);
    const retryButton = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Retry"
    );
    expect(retryButton).toBeDefined();

    await act(async () => {
      retryButton?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(copyPlaysetStartImages).toHaveBeenLastCalledWith({
      playsetStartId: "start-1",
      imageCopies: [portraitCopy],
    });
    expect(startFromPlayset).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/campaigns/campaign-from-playset");
  });

  it("closes on Escape normally, but not while an image copy is incomplete (#373 review)", async () => {
    const handleClose = vi.fn();
    listRulesets.mockResolvedValue([
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ]);
    const portraitCopy = {
      sourcePath: "playset-1/npc-1/portrait.png",
      targetPath: "world-from-playset/npc-copy-1/portrait.png",
    };
    startFromPlayset.mockResolvedValue({
      campaignId: "campaign-from-playset",
      worldId: "world-from-playset",
      playsetStartId: "start-1",
      imageCopies: [portraitCopy],
    });
    copyPlaysetStartImages.mockResolvedValue({
      failedCopies: [portraitCopy],
      completed: false,
    });

    await renderDialog("playset-1", handleClose);

    async function pressEscape() {
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      await act(async () => {
        dialog?.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    // Before any copy is pending, Escape dismisses the form like Cancel.
    await pressEscape();
    expect(handleClose).toHaveBeenCalledTimes(1);

    handleClose.mockClear();
    await fillCampaignName("Harbour Campaign");
    await act(async () => {
      createButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.body.textContent).toContain("portrait.png");

    // With the copy incomplete, Escape must not dismiss the form: the
    // missing-images alert and Retry stay instead of the started
    // campaign being abandoned with its read grant still open.
    await pressEscape();
    expect(handleClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("portrait.png");
    const retryButton = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Retry"
    );
    expect(retryButton).toBeDefined();
  });

  it("offers a Retry that only records completion when the copies landed but recording it failed (#373)", async () => {
    listRulesets.mockResolvedValue([
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ]);
    const portraitCopy = {
      sourcePath: "playset-1/npc-1/portrait.png",
      targetPath: "world-from-playset/npc-copy-1/portrait.png",
    };
    startFromPlayset.mockResolvedValue({
      campaignId: "campaign-from-playset",
      worldId: "world-from-playset",
      playsetStartId: "start-1",
      imageCopies: [portraitCopy],
    });
    copyPlaysetStartImages
      .mockResolvedValueOnce({ failedCopies: [], completed: false })
      .mockResolvedValue({ failedCopies: [], completed: true });

    await renderDialog("playset-1");
    await fillCampaignName("Harbour Campaign");

    await act(async () => {
      createButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(navigate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "recording that didn't finish"
    );

    const retryButton = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Retry"
    );
    await act(async () => {
      retryButton?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(copyPlaysetStartImages).toHaveBeenLastCalledWith({
      playsetStartId: "start-1",
      imageCopies: [],
    });
    expect(navigate).toHaveBeenCalledWith("/campaigns/campaign-from-playset");
  });

  it("still creates an empty campaign through the store when no playset is given (#391)", async () => {
    listRulesets.mockResolvedValue([
      {
        id: "classic",
        name: "Ironsworn",
        source: "built-in",
        hasRow: true,
        creator: null,
      },
    ]);

    await renderDialog();
    await fillCampaignName("Empty Campaign");

    await act(async () => {
      createButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(state.campaigns.createCampaign).toHaveBeenCalledWith(
      "Empty Campaign",
      "guided",
      "classic"
    );
    expect(startFromPlayset).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/campaigns/campaign-1");
  });
});
