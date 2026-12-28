/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import { UserCard } from "./UserCard";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Seam under test: the on-screen words of the people list's user card
 * (#724, spec #707's GM wording). A GM in a guided campaign is labelled
 * "GM" under their name, and a member who is not a GM is offered as
 * "Make GM". No on-screen Guide. Code identifiers (updateCampaignGM,
 * CampaignType.Guided) and the stored `guided` campaign value stay
 * unchanged.
 *
 * The store is mocked at its boundary; useCampaignType runs for real, so
 * the signed-in viewer is the campaign's GM viewing other members.
 */

const mockState = {
  auth: { uid: "gm-1" },
  users: {
    userMap: {
      "gm-1": { doc: { displayName: "Rowan GM" } },
      "player-2": { doc: { displayName: "Pat Player" } },
    },
    loadUserDocument: () => Promise.resolve(),
  },
  campaigns: {
    currentCampaign: {
      currentCampaignId: "campaign-1",
      currentCampaign: {
        type: "guided",
        gmIds: ["gm-1"],
        characters: [{ uid: "gm-1" }, { uid: "player-2" }],
      },
      updateCampaignGM: () => Promise.resolve(),
      removePlayerFromCampaign: () => Promise.resolve(),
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
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof mockState) => unknown) =>
    selector(mockState),
}));
vi.mock("components/shared/UserAvatar", () => ({
  UserAvatar: () => <div>avatar</div>,
}));

describe("UserCard says GM (#724)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render(node: ReactNode): HTMLDivElement {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ThemeProvider theme={createTheme()}>{node}</ThemeProvider>);
    });
    return container;
  }

  it("labels a GM in a guided campaign 'GM' under their name", () => {
    const view = render(<UserCard uid="gm-1" />);

    expect(view.textContent ?? "").toContain("Rowan GM");
    // The GM label is its own line under the name, not part of the name.
    const labels = Array.from(view.querySelectorAll("p")).map(
      (el) => el.textContent ?? ""
    );
    expect(labels).toContain("GM");
    expect(view.textContent ?? "").not.toMatch(/guide/i);
  });

  it("offers 'Make GM' for a member who is not a GM", () => {
    const view = render(<UserCard uid="player-2" />);

    const buttons = Array.from(view.querySelectorAll("button")).map(
      (el) => el.textContent ?? ""
    );
    expect(buttons).toContain("Make GM");
    expect(view.textContent ?? "").not.toMatch(/guide/i);
  });
});
