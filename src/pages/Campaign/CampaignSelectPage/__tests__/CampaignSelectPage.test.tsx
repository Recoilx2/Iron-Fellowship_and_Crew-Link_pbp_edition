/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter } from "react-router-dom";
import type { CampaignDocument } from "api-calls/campaign/_campaign.type";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { LAST_OPENED_CAMPAIGN_STORAGE_KEY } from "../../lastOpenedCampaign";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The home's seams: the campaigns and people the app already loaded,
// the signed-in person, and the ruleset catalogue names, through the
// store and the catalogue hook. The page frame is stubbed with its
// setup flag exposed, so the test can prove the home asks for it.
type TestCampaignMap = Record<string, CampaignDocument>;
type TestState = {
  auth: {
    uid: string;
    user: { uid: string; displayName: string | null };
  };
  campaigns: {
    campaignMap: TestCampaignMap;
    loading: boolean;
    error?: string;
  };
  users: {
    userMap: Record<string, { doc?: { displayName: string } }>;
    loadUserDocuments: (userIds: string[]) => void;
  };
};

const state: TestState = {
  auth: {
    uid: "rowan-id",
    user: { uid: "rowan-id", displayName: "Rowan" },
  },
  campaigns: { campaignMap: {}, loading: false },
  users: {
    userMap: {
      "rowan-id": { doc: { displayName: "Rowan" } },
      "sam-id": { doc: { displayName: "Sam" } },
    },
    loadUserDocuments: () => {},
  },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));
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
    pickedId: "classic",
    setPickedId: () => {},
  }),
}));
vi.mock("components/shared/Layout", () => ({
  PageHeader: (props: {
    label?: string;
    actions?: React.ReactNode;
    children?: React.ReactNode;
  }) => (
    <div>
      {props.label && <h1>{props.label}</h1>}
      {props.actions}
      {props.children}
    </div>
  ),
  PageContent: (props: {
    children?: React.ReactNode;
    setup?: boolean;
    isPaper?: boolean;
  }) => (
    <div data-setup={props.setup ? "true" : "false"}>{props.children}</div>
  ),
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/EmptyState/EmptyState", () => ({
  EmptyState: (props: {
    title?: string;
    message?: React.ReactNode;
    callToAction?: React.ReactNode;
  }) => (
    <div>
      <p>{props.title}</p>
      <p>{props.message}</p>
      {props.callToAction}
    </div>
  ),
}));
import { CampaignSelectPage } from "../CampaignSelectPage";

const theme = createTheme();

function campaign(fields: Partial<CampaignDocument>): CampaignDocument {
  return {
    name: "Campaign",
    users: ["rowan-id"],
    characters: [],
    type: CampaignType.Guided,
    rulesetId: "classic",
    ...fields,
  };
}

function continueHrefs(view: HTMLElement): Array<string | null> {
  return Array.from(view.querySelectorAll("a"))
    .filter((link) => link.textContent?.trim() === "Continue")
    .map((link) => link.getAttribute("href"));
}

describe("CampaignSelectPage campaigns home (#749)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    localStorage.clear();
    state.campaigns = { campaignMap: {}, loading: false };
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <CampaignSelectPage />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    return container;
  }

  it("leads with the campaign opened last, then the ones you run, then the ones you play in", () => {
    state.campaigns.campaignMap = {
      "hero-id": campaign({
        name: "Saltmere sessions",
        gmIds: ["rowan-id"],
        rulesetId: "starforged",
      }),
      "gm-id": campaign({ name: "Alpha GM run", gmIds: ["rowan-id"] }),
      "player-id": campaign({
        name: "Lantern Hill",
        gmIds: ["sam-id"],
        users: ["sam-id", "rowan-id"],
      }),
      "nogm-id": campaign({
        name: "Quiet Harbour",
        gmIds: [],
        users: ["rowan-id"],
      }),
    };
    localStorage.setItem(LAST_OPENED_CAMPAIGN_STORAGE_KEY, "hero-id");

    const view = renderPage();
    const text = view.textContent ?? "";

    expect(view.querySelector("h1")?.textContent).toBe("Welcome back, Rowan");
    // The hero comes first, before both group headings.
    expect(text.indexOf("Saltmere sessions")).toBeLessThan(
      text.indexOf("Your campaigns")
    );
    expect(continueHrefs(view)[0]).toBe("/campaigns/hero-id");
    // Each campaign shows its ruleset, its role and who runs it.
    expect(text).toContain("Starforged");
    expect(text).toContain("Ironsworn");
    expect(text).toContain("GM: Rowan");
    expect(text).toContain("GM: Sam");
    expect(text).toContain("No GM yet");
    expect(text).toContain("Player");
    expect(text.toLowerCase()).not.toContain("guide");
    // The ones you run follow the hero, the ones you play in last.
    expect(text.indexOf("Your campaigns")).toBeLessThan(
      text.indexOf("Alpha GM run")
    );
    expect(text.indexOf("Alpha GM run")).toBeLessThan(
      text.indexOf("Campaigns you play in")
    );
    expect(text.indexOf("Campaigns you play in")).toBeLessThan(
      text.indexOf("Lantern Hill")
    );
    // New campaign is always there, to its page.
    const newLinks = Array.from(view.querySelectorAll("a")).filter((link) =>
      link.textContent?.includes("New campaign")
    );
    expect(newLinks.length).toBeGreaterThan(0);
    expect(newLinks[0]?.getAttribute("href")).toBe("/campaigns/new");
    // The home passes the page frame's setup flag.
    expect(view.querySelector("[data-setup]")?.getAttribute("data-setup")).toBe(
      "true"
    );
  });

  it("ignores a recorded campaign you no longer belong to", () => {
    state.campaigns.campaignMap = {
      "gm-id": campaign({ name: "Alpha GM run", gmIds: ["rowan-id"] }),
    };
    localStorage.setItem(LAST_OPENED_CAMPAIGN_STORAGE_KEY, "left-id");

    const view = renderPage();
    const text = view.textContent ?? "";

    // No hero ahead of the groups: the only campaign sits in its group.
    expect(text.indexOf("Alpha GM run")).toBeGreaterThan(
      text.indexOf("Your campaigns")
    );
    expect(continueHrefs(view)).toEqual(["/campaigns/gm-id"]);
  });

  it("shows the empty state saying what a campaign is, with New campaign", () => {
    const view = renderPage();
    const text = view.textContent ?? "";

    expect(text).toContain("No campaigns yet");
    expect(text.toLowerCase()).toContain("campaign is");
    const newLinks = Array.from(view.querySelectorAll("a")).filter((link) =>
      link.textContent?.includes("New campaign")
    );
    expect(newLinks.length).toBeGreaterThan(0);
    expect(newLinks[0]?.getAttribute("href")).toBe("/campaigns/new");
    expect(view.querySelector("[data-setup]")?.getAttribute("data-setup")).toBe(
      "true"
    );
  });
});
