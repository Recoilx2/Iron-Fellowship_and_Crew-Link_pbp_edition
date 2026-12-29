/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MemoryRouter } from "react-router-dom";
import type { CampaignDocument } from "api-calls/campaign/_campaign.type";
import { CampaignType } from "api-calls/campaign/_campaign.type";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The card's seam: the signed-in user's id (for their role) and the
// people it loads names for, through the store.
type TestState = {
  auth: { uid: string };
  users: {
    userMap: Record<string, { doc?: { displayName: string } }>;
    loadUserDocuments: (userIds: string[]) => void;
  };
};

const state: TestState = {
  auth: { uid: "rowan-id" },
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

import { CampaignCard } from "../CampaignCard";

const theme = createTheme();

function campaign(fields: Partial<CampaignDocument>): CampaignDocument {
  return {
    name: "Saltmere sessions",
    users: ["rowan-id"],
    characters: [],
    gmIds: ["rowan-id"],
    type: CampaignType.Guided,
    rulesetId: "starforged",
    ...fields,
  };
}

describe("CampaignCard (#749)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function renderCard(props: {
    campaign: CampaignDocument;
    campaignId: string;
    rulesetName?: string;
  }) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <CampaignCard {...props} />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    return container;
  }

  it("reads GM: <name>, shows the ruleset and role, and offers Continue to the campaign", () => {
    const view = renderCard({
      campaign: campaign({}),
      campaignId: "camp-1",
      rulesetName: "Starforged",
    });

    const text = view.textContent ?? "";
    expect(text).toContain("Saltmere sessions");
    expect(text).toContain("GM: Rowan");
    expect(text).toContain("Starforged");
    expect(text).toContain("GM");
    expect(text.toLowerCase()).not.toContain("guide");

    const continueLink = Array.from(view.querySelectorAll("a")).find(
      (link) => link.textContent?.trim() === "Continue"
    );
    expect(continueLink?.getAttribute("href")).toBe("/campaigns/camp-1");
  });

  it("reads No GM yet for a campaign nobody runs, and Player for its player", () => {
    const view = renderCard({
      campaign: campaign({ gmIds: [], users: ["rowan-id"] }),
      campaignId: "camp-2",
      rulesetName: "Ironsworn",
    });

    const text = view.textContent ?? "";
    expect(text).toContain("No GM yet");
    expect(text).toContain("Player");
    expect(text.toLowerCase()).not.toContain("guide");
  });

  it("reads GM: <name> for another GM, and Player as the role of a campaign they only play in", () => {
    const view = renderCard({
      campaign: campaign({ gmIds: ["sam-id"], users: ["sam-id", "rowan-id"] }),
      campaignId: "camp-3",
      rulesetName: "Ironsworn",
    });

    const text = view.textContent ?? "";
    expect(text).toContain("GM: Sam");
    expect(text).toContain("Player");
    expect(text).not.toContain("GM: Rowan");
  });
});
