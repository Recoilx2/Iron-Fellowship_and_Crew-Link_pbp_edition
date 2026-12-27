/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { GuideOnlyHeader } from "components/features/worlds/common/GuideOnlyHeader";
import { GuideAndPlayerHeader } from "components/features/worlds/common/GuideAndPlayerHeader";
import { WorldEmptyState } from "components/features/worlds/WorldEmptyState";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Seam under test: the on-screen words of the world section headers and the
 * world empty state (#758, spec #707's GM wording). The GM-only section is
 * headed "GM only", the shared one "GM and players", and a player in a guided
 * campaign with no world reads "Only your GM can add a world to this
 * campaign." No on-screen Guide, Guides or Guided. Code identifiers
 * (GuideOnlyHeader, GuideAndPlayerHeader, showGuidedPlayerView) and the
 * stored `guided` campaign value stay unchanged.
 *
 * The store is mocked at its boundary; useCampaignType runs for real, so the
 * empty-state case is a guided campaign whose player is not a GM.
 */

const mockState = {
  auth: { uid: "player-1" },
  campaigns: {
    currentCampaign: {
      currentCampaignId: "campaign-1",
      currentCampaign: {
        type: "guided",
        gmIds: ["gm-1"],
        characters: [{ uid: "player-1" }, { uid: "player-2" }],
      },
      updateCampaign: () => Promise.resolve(),
    },
  },
  characters: {
    currentCharacter: {
      currentCharacterId: undefined as string | undefined,
      currentCharacter: undefined,
      updateCurrentCharacter: () => Promise.resolve(),
    },
  },
  worlds: {
    currentWorld: { currentWorld: undefined },
    createWorld: () => Promise.resolve("world-1"),
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof mockState) => unknown) =>
    selector(mockState),
}));
vi.mock("hooks/useRulesetProfile", () => ({
  useRulesetProfile: () => ({
    labels: { locations: "locations", npcs: "npcs" },
  }),
}));
vi.mock("providers/ThemeProvider/useThemeValue", () => ({
  useThemeValue: () => null,
}));

describe("world screens say GM (#758)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    vi.clearAllMocks();
  });

  function render(node: ReactNode): HTMLDivElement {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(node);
    });
    return container;
  }

  it("heads the GM-only section 'GM only'", () => {
    const view = render(<GuideOnlyHeader />);

    expect(view.querySelector("h2")?.textContent).toBe("GM only");
    expect(view.textContent ?? "").not.toMatch(/guide/i);
  });

  it("heads the shared section 'GM and players'", () => {
    const view = render(<GuideAndPlayerHeader />);

    expect(view.querySelector("h2")?.textContent).toBe("GM and players");
    expect(view.textContent ?? "").not.toMatch(/guide/i);
  });

  it("tells a guided campaign's player that only their GM can add a world", () => {
    const view = render(<WorldEmptyState />);

    expect(view.textContent ?? "").toContain(
      "No world found. Only your GM can add a world to this campaign."
    );
    expect(view.textContent ?? "").not.toMatch(/guide/i);
  });
});
