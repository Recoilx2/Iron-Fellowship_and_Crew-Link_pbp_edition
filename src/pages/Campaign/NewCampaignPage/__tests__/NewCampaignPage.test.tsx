/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter, useLocation } from "react-router-dom";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listRulesets = vi.hoisted(() => vi.fn());
const listPlaysets = vi.hoisted(() => vi.fn());
const startFromPlayset = vi.hoisted(() => vi.fn());
const copyPlaysetStartImages = vi.hoisted(() => vi.fn());

vi.mock("data/rulesetCatalogue", () => ({
  list: listRulesets,
}));
vi.mock("api-calls/playsets/listPlaysets", () => ({
  listPlaysets,
}));
vi.mock("api-calls/playsets/startFromPlayset", () => ({
  startFromPlayset,
}));
vi.mock("api-calls/playsets/copyPlaysetStartImages", () => ({
  copyPlaysetStartImages,
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: {
    children?: React.ReactNode;
    setup?: boolean;
  }) => <div data-setup={String(!!props.setup)}>{props.children}</div>,
}));

type TestState = {
  auth: { uid: string };
  campaigns: {
    createCampaign: (
      label: string,
      type: string,
      rulesetId: string
    ) => Promise<string>;
  };
};

const state: TestState = {
  auth: { uid: "me" },
  campaigns: { createCampaign: vi.fn(async () => "campaign-1") },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { NewCampaignPage } from "../NewCampaignPage";

const theme = createTheme();

function catalogueEntries() {
  return [
    {
      id: "classic",
      name: "Ironsworn",
      source: "built-in" as const,
      hasRow: true,
      creator: null,
    },
    {
      id: "starforged",
      name: "Starforged",
      source: "built-in" as const,
      hasRow: true,
      creator: null,
    },
    {
      id: "mine-1",
      name: "My Salt Rules",
      source: "user" as const,
      hasRow: true,
      creator: "me",
    },
    {
      id: "other-1",
      name: "Someone Elses Rules",
      source: "user" as const,
      hasRow: true,
      creator: "other-gm",
    },
  ];
}

function adventureRow(
  fields: {
    id?: string;
    name?: string;
    description?: string;
    suggested_ruleset_id?: string | null;
    archived_at?: string | null;
  } = {}
) {
  return {
    id: "adventure-1",
    name: "The Salt Ledger",
    creator: "me",
    description: "A ledger of tides and debts.",
    introduction: "",
    content_filter: {},
    suggested_ruleset_id: null,
    use_setting_truths: false,
    archived_at: null,
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
    ...fields,
  };
}

describe("NewCampaignPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    window.sessionStorage.clear();
    vi.clearAllMocks();
  });

  async function unmountPage() {
    await act(async () => {
      root?.unmount();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    container?.remove();
    root = undefined;
    container = undefined;
  }

  function LocationProbe() {
    const location = useLocation();
    return (
      <div data-testid="location">
        {location.pathname}
        {location.search}
      </div>
    );
  }

  async function renderPage(initialPath = "/campaigns/new") {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[initialPath]}>
            <NewCampaignPage />
            <LocationProbe />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    // Let the catalogue and adventure list promises settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  function buttonWithText(text: string): HTMLButtonElement | undefined {
    return Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === text
    ) as HTMLButtonElement | undefined;
  }

  async function clickButton(text: string) {
    const button = buttonWithText(text);
    expect(button, `button ${text}`).not.toBeUndefined();
    await act(async () => {
      button!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function fillCampaignName(name: string) {
    const nameLabel = [...document.querySelectorAll("label")].find(
      (label) => label.textContent === "Campaign name"
    );
    const nameField = nameLabel?.htmlFor
      ? document.querySelector<HTMLInputElement>(
          `[id='${nameLabel.htmlFor}']`
        )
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

  async function chooseByValue(value: string) {
    const input = document.querySelector<HTMLInputElement>(
      `input[type='radio'][value='${value}']`
    );
    expect(input, `radio ${value}`).not.toBeNull();
    await act(async () => {
      input!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function checkedRadioValue(): string | null {
    return (
      document.querySelector<HTMLInputElement>(
        "input[type='radio']:checked"
      )?.value ?? null
    );
  }

  it("opens on step 1 with With a GM chosen, the setup flag set, and Next disabled until a name is typed", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);

    const view = await renderPage();

    expect(view.querySelector("[data-setup='true']")).not.toBeNull();
    expect(view.textContent).toContain("New campaign");
    expect(view.textContent).toContain("Step 1 of 4");
    expect(view.textContent).toContain("With a GM");
    expect(buttonWithText("Next: Rules")?.disabled).toBe(true);

    await fillCampaignName("   ");
    expect(buttonWithText("Next: Rules")?.disabled).toBe(true);

    await fillCampaignName("Debts of Skarn");
    expect(buttonWithText("Next: Rules")?.disabled).toBe(false);
  });

  it("never lists an archived adventure in the adventure step (#833)", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    const all = [
      adventureRow(),
      adventureRow({
        id: "adventure-archived",
        name: "The Archived Ledger",
        archived_at: "2027-01-01T00:00:00.000Z",
      }),
    ];
    // The fake boundary honours the list call's exclusion (#833).
    listPlaysets.mockImplementation(
      async (options?: { includeArchived?: boolean }) =>
        options?.includeArchived
          ? all
          : all.filter((row) => !row.archived_at)
    );

    const view = await renderPage(
      "/campaigns/new?step=3&name=Debts%20of%20Skarn"
    );

    expect(listPlaysets).toHaveBeenCalledWith({ includeArchived: false });
    expect(view.textContent).toContain("Step 3 of 4");
    expect(view.textContent).toContain("The Salt Ledger");
    expect(view.textContent).not.toContain("The Archived Ledger");
  });

  it("shows the generic message with a ref code and keeps Next disabled when the catalogue read fails", async () => {
    listRulesets.mockRejectedValue(new Error("rulesets request failed: boom"));
    listPlaysets.mockResolvedValue([adventureRow()]);

    const view = await renderPage(
      "/campaigns/new?step=2&name=Debts%20of%20Skarn"
    );

    expect(view.textContent).toContain("Step 2 of 4");
    expect(view.textContent).toMatch(/ref:\s*[A-Z0-9]+/i);
    expect(view.textContent).not.toContain("boom");
    expect(buttonWithText("Next: Adventure")?.disabled).toBe(true);
  });

  it("starts the rules on Ironsworn, labels whose ruleset each is, and keeps choices going back and forward to the summary", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);

    const view = await renderPage();
    await fillCampaignName("Debts of Skarn");

    // Co-op is the second whole-card choice on step 1.
    const coopHeading = [...document.querySelectorAll("span")].find(
      (el) => el.textContent?.trim() === "Co-op"
    );
    await act(async () => {
      coopHeading
        ?.closest("button")
        ?.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await clickButton("Next: Rules");
    expect(view.textContent).toContain("Step 2 of 4");
    expect(view.textContent).toContain("Ironsworn");
    expect(view.textContent).toContain("Built in");
    expect(view.textContent).toContain("Yours");
    expect(view.textContent).toContain("Another GM's");
    expect(checkedRadioValue()).toBe("classic");

    await chooseByValue("starforged");
    expect(checkedRadioValue()).toBe("starforged");

    await clickButton("Next: Adventure");
    expect(view.textContent).toContain("Step 3 of 4");
    expect(view.textContent).toContain("No adventure (open play)");
    expect(view.textContent).toContain("The Salt Ledger");
    expect(view.textContent).toContain("A ledger of tides and debts.");
    expect(checkedRadioValue()).toBe("");

    // Back keeps the rules choice.
    await clickButton("Back");
    expect(view.textContent).toContain("Step 2 of 4");
    expect(checkedRadioValue()).toBe("starforged");

    await clickButton("Next: Adventure");
    await chooseByValue("adventure-1");
    await clickButton("Next: Invite");

    expect(view.textContent).toContain("Step 4 of 4");
    expect(view.textContent).toContain("Debts of Skarn");
    expect(view.textContent).toContain("Co-op");
    expect(view.textContent).toContain("Starforged");
    expect(view.textContent).toContain("The Salt Ledger");
    // Each summary choice links back to its step.
    const stepLinks = [...document.querySelectorAll("a")].map((a) =>
      a.getAttribute("href")
    );
    expect(stepLinks.some((href) => href?.includes("step=1"))).toBe(true);
    expect(stepLinks.some((href) => href?.includes("step=2"))).toBe(true);
    expect(stepLinks.some((href) => href?.includes("step=3"))).toBe(true);
  });

  it("falls back to Ironsworn when the address ruleset is no longer in the catalogue", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);

    await renderPage(
      "/campaigns/new?step=2&name=Debts%20of%20Skarn&ruleset=gone-1"
    );

    expect(checkedRadioValue()).toBe("classic");
  });

  it("falls back to no adventure when the address adventure is no longer listed", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);

    const view = await renderPage(
      "/campaigns/new?step=3&name=Debts%20of%20Skarn&ruleset=starforged&adventure=gone-1"
    );

    expect(checkedRadioValue()).toBe("");
    expect(view.textContent).toContain(
      "That adventure isn't available. Pick one below or play without one."
    );
    await clickButton("Next: Invite");
    expect(view.textContent).toContain("No adventure");
  });

  it("lands on step 3 with nothing chosen and the plain note for an unknown adventure in the address", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);

    const view = await renderPage("/campaigns/new?adventure=gone-1");

    expect(view.textContent).toContain("Step 3 of 4");
    expect(checkedRadioValue()).toBe("");
    expect(view.textContent).toContain(
      "That adventure isn't available. Pick one below or play without one."
    );
  });

  it("lands on step 3 with the plain note when the address adventure cannot be read", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockRejectedValue(new Error("adventures request failed: boom"));

    const view = await renderPage("/campaigns/new?adventure=adventure-1");

    expect(view.textContent).toContain("Step 3 of 4");
    expect(checkedRadioValue()).toBe("");
    expect(view.textContent).toContain("Error loading adventures.");
    expect(view.textContent).toContain(
      "That adventure isn't available. Pick one below or play without one."
    );
    expect(view.textContent).not.toContain("boom");
  });

  it("names the address adventure, starts the rules on its suggestion, and shows it chosen in step 3", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([
      adventureRow(),
      adventureRow({
        id: "adventure-2",
        name: "The Drowned Coast",
        description: "A coast that drowns twice a day.",
        suggested_ruleset_id: "starforged",
      }),
    ]);

    const view = await renderPage("/campaigns/new?adventure=adventure-2");

    expect(view.textContent).toContain("New campaign from The Drowned Coast");
    await fillCampaignName("Debts of Skarn");
    await clickButton("Next: Rules");
    expect(checkedRadioValue()).toBe("starforged");

    await clickButton("Next: Adventure");
    expect(view.textContent).toContain("Step 3 of 4");
    expect(checkedRadioValue()).toBe("adventure-2");
    expect(view.textContent).toContain("Suggests Starforged");
  });

  it("shows the mismatch note when an adventure suggesting another ruleset is picked by hand with no rules in the address", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([
      adventureRow({
        id: "adventure-starforged",
        name: "The Drowned Coast",
        description: "A coast that drowns twice a day.",
        suggested_ruleset_id: "starforged",
      }),
    ]);

    // No ruleset in the address and no adventure the address opened
    // with: step 2 starts on Ironsworn, and picking a
    // Starforged-suggesting adventure must not move the rules by
    // itself — the note offers the switch instead (#763).
    const view = await renderPage(
      "/campaigns/new?step=3&name=Debts%20of%20Skarn"
    );

    await chooseByValue("adventure-starforged");
    expect(view.textContent).toContain(
      "The Drowned Coast suggests Starforged."
    );
    expect(
      view.querySelector('[data-testid="location"]')?.textContent
    ).not.toContain("ruleset=");

    await clickButton("Switch to Starforged");
    expect(
      view.querySelector('[data-testid="location"]')?.textContent
    ).toContain("ruleset=starforged");

    await clickButton("Back");
    expect(checkedRadioValue()).toBe("starforged");
  });

  it("lists adventures suggesting the chosen ruleset first, and Switch on the mismatch note changes the rules choice", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([
      adventureRow({
        id: "adventure-starforged",
        name: "The Drowned Coast",
        description: "A coast that drowns twice a day.",
        suggested_ruleset_id: "starforged",
      }),
      adventureRow({
        id: "adventure-classic",
        name: "The Salt Ledger",
        suggested_ruleset_id: "classic",
      }),
      adventureRow({
        id: "adventure-none",
        name: "An Unsuggested Tale",
        description: "No rules are suggested here.",
      }),
    ]);

    const view = await renderPage(
      "/campaigns/new?step=3&name=Debts%20of%20Skarn&ruleset=classic"
    );

    const radioValues = [...document.querySelectorAll("input[type='radio']")].map(
      (input) => (input as HTMLInputElement).value
    );
    expect(radioValues).toEqual([
      "",
      "adventure-classic",
      "adventure-starforged",
      "adventure-none",
    ]);
    expect(view.textContent).toContain("Suggests Ironsworn");
    expect(view.textContent).toContain("Suggests Starforged");

    await chooseByValue("adventure-starforged");
    expect(view.textContent).toContain(
      "The Drowned Coast suggests Starforged."
    );
    expect(buttonWithText("Switch to Starforged")).toBeDefined();

    await clickButton("Switch to Starforged");
    expect(view.textContent).not.toContain(
      "The Drowned Coast suggests Starforged."
    );
    expect(
      view.querySelector('[data-testid="location"]')?.textContent
    ).toContain("ruleset=starforged");

    await clickButton("Back");
    expect(view.textContent).toContain("Step 2 of 4");
    expect(checkedRadioValue()).toBe("starforged");
  });

  it("keeps the choices on a reload through the address", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);

    const view = await renderPage(
      "/campaigns/new?step=3&name=Debts%20of%20Skarn&type=co-op&ruleset=starforged&adventure=adventure-1"
    );

    expect(view.textContent).toContain("Step 3 of 4");
    expect(checkedRadioValue()).toBe("adventure-1");
    await clickButton("Next: Invite");
    expect(view.textContent).toContain("Debts of Skarn");
    expect(view.textContent).toContain("Co-op");
    expect(view.textContent).toContain("Starforged");
    expect(view.textContent).toContain("The Salt Ledger");
  });

  it("creates once however often Create campaign is pressed, then shows the join link and Open the campaign", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);
    let resolveCreate: (campaignId: string) => void = () => {};
    state.campaigns.createCampaign = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveCreate = resolve;
        })
    );

    const view = await renderPage(
      "/campaigns/new?step=4&name=Saltmere%20sessions&type=guided&ruleset=classic"
    );

    expect(buttonWithText("Create campaign")).toBeDefined();
    expect(view.textContent).not.toContain("/join");

    // Pressed again while the first create is still in flight.
    await clickButton("Create campaign");
    await clickButton("Create campaign").catch(() => {});

    await act(async () => {
      resolveCreate("campaign-1");
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(state.campaigns.createCampaign).toHaveBeenCalledTimes(1);
    expect(state.campaigns.createCampaign).toHaveBeenCalledWith(
      "Saltmere sessions",
      "guided",
      "classic"
    );
    expect(startFromPlayset).not.toHaveBeenCalled();
    // The created campaign rides in the address, so a reload or Back
    // to this step never creates a second one.
    expect(view.querySelector('[data-testid="location"]')?.textContent).toContain(
      "campaign=campaign-1"
    );
    const joinField = view.querySelector<HTMLInputElement>(
      "input[readonly]"
    );
    expect(joinField?.value).toContain("/campaigns/campaign-1/join");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await clickButton("Copy");
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("/campaigns/campaign-1/join")
    );
    expect(buttonWithText("Copy")).toBeDefined();
    expect(buttonWithText("Open the campaign")).toBeDefined();
    expect(buttonWithText("Create campaign")).toBeUndefined();
  });

  it("shows no join link for a solo campaign", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);
    state.campaigns.createCampaign = vi.fn(async () => "campaign-solo");

    const view = await renderPage(
      "/campaigns/new?step=4&name=Solo%20sessions&type=solo&ruleset=classic"
    );
    await clickButton("Create campaign");

    expect(state.campaigns.createCampaign).toHaveBeenCalledTimes(1);
    expect(buttonWithText("Open the campaign")).toBeDefined();
    expect(buttonWithText("Copy")).toBeUndefined();
    expect(view.querySelector("input[readonly]")).toBeNull();
    expect(view.textContent).not.toContain("/join");
  });

  it("makes no second create on a reload of a created campaign's address", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);
    state.campaigns.createCampaign = vi.fn(async () => "campaign-1");

    const view = await renderPage(
      "/campaigns/new?step=4&name=Saltmere%20sessions&type=guided&ruleset=classic&campaign=campaign-1"
    );

    expect(state.campaigns.createCampaign).not.toHaveBeenCalled();
    expect(buttonWithText("Create campaign")).toBeUndefined();
    expect(buttonWithText("Open the campaign")).toBeDefined();
    expect(
      view.querySelector<HTMLInputElement>("input[readonly]")?.value
    ).toContain("/campaigns/campaign-1/join");
  });

  it("starts the picked adventure instead of creating an empty campaign", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);
    state.campaigns.createCampaign = vi.fn(async () => "campaign-1");
    startFromPlayset.mockResolvedValue({
      campaignId: "campaign-from-adventure",
      worldId: "world-from-adventure",
      playsetStartId: "start-1",
      imageCopies: [],
    });
    copyPlaysetStartImages.mockResolvedValue({
      failedCopies: [],
      completed: true,
    });

    const view = await renderPage(
      "/campaigns/new?step=4&name=Saltmere%20sessions&type=guided&ruleset=classic&adventure=adventure-1"
    );
    await clickButton("Create campaign");

    expect(startFromPlayset).toHaveBeenCalledWith({
      playsetId: "adventure-1",
      campaignName: "Saltmere sessions",
      campaignType: "guided",
      rulesetId: "classic",
    });
    expect(state.campaigns.createCampaign).not.toHaveBeenCalled();
    expect(buttonWithText("Open the campaign")).toBeDefined();
    expect(
      view.querySelector<HTMLInputElement>("input[readonly]")?.value
    ).toContain("/campaigns/campaign-from-adventure/join");
  });

  it("finds the created campaign again on the earlier history entry browser Back lands on", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);
    state.campaigns.createCampaign = vi.fn(async () => "campaign-1");

    const address =
      "/campaigns/new?step=4&name=Saltmere%20sessions&type=guided&ruleset=classic";
    await renderPage(address);
    await clickButton("Create campaign");
    expect(state.campaigns.createCampaign).toHaveBeenCalledTimes(1);
    expect(buttonWithText("Open the campaign")).toBeDefined();

    // Browser Back goes to step 3's entry, pushed before creation
    // and carrying no campaign param; Next from there lands back on
    // this same address. The created campaign must still be found
    // (from session storage for these choices), not created again.
    await unmountPage();
    const view = await renderPage(address);

    expect(state.campaigns.createCampaign).toHaveBeenCalledTimes(1);
    expect(buttonWithText("Create campaign")).toBeUndefined();
    expect(buttonWithText("Open the campaign")).toBeDefined();
    expect(
      view.querySelector<HTMLInputElement>("input[readonly]")?.value
    ).toContain("/campaigns/campaign-1/join");
  });

  it("names the missing pictures again after a reload mid-copy, and Retry copies only those", async () => {
    listRulesets.mockResolvedValue(catalogueEntries());
    listPlaysets.mockResolvedValue([adventureRow()]);
    state.campaigns.createCampaign = vi.fn(async () => "campaign-1");
    const portraitCopy = {
      sourcePath: "playset-1/npc-1/portrait.png",
      targetPath: "world-from-playset/npc-copy-1/portrait.png",
    };
    startFromPlayset.mockResolvedValue({
      campaignId: "campaign-from-adventure",
      worldId: "world-from-adventure",
      playsetStartId: "start-1",
      imageCopies: [portraitCopy],
    });
    copyPlaysetStartImages
      .mockResolvedValueOnce({
        failedCopies: [portraitCopy],
        completed: false,
      })
      .mockResolvedValue({ failedCopies: [], completed: true });

    const view = await renderPage(
      "/campaigns/new?step=4&name=Saltmere%20sessions&type=guided&ruleset=classic&adventure=adventure-1"
    );
    await clickButton("Create campaign");
    expect(view.textContent).toContain("portrait.png");
    expect(buttonWithText("Open the campaign")).toBeUndefined();
    const createdAddress =
      view.querySelector('[data-testid="location"]')?.textContent ?? "";
    expect(createdAddress).toContain("campaign=campaign-from-adventure");

    // A reload mid-copy restores the pending retry from session
    // storage: the missing picture is named again, Open stays
    // withheld, and no second start is made.
    await unmountPage();
    const reloaded = await renderPage(createdAddress);
    expect(startFromPlayset).toHaveBeenCalledTimes(1);
    expect(reloaded.textContent).toContain("portrait.png");
    expect(buttonWithText("Open the campaign")).toBeUndefined();

    await clickButton("Retry");
    expect(copyPlaysetStartImages).toHaveBeenLastCalledWith({
      playsetStartId: "start-1",
      imageCopies: [portraitCopy],
    });
    expect(buttonWithText("Open the campaign")).toBeDefined();
  });

  it("keeps the old create-campaign dialog deleted (#746)", () => {
    const dialogFile = join(
      // vitest shims __dirname in both its node and jsdom environments.
      __dirname,
      "..",
      "..",
      "CampaignSelectPage/components/CreateCampaignDialog.tsx"
    );
    expect(existsSync(dialogFile)).toBe(false);
  });
});
