/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";
import type { LocationWithGMProperties } from "stores/world/currentWorld/locations/locations.slice.type";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Seam under test: the open location view (#340) -- the party panel
 * shows beside an open location map on the campaign page, with the
 * campaign's characters, and nowhere else: not on a world opened on
 * its own page, and not on the world tab of a character sheet (which
 * sets the same current campaign). The map, editors and dialogs are
 * stubbed: this suite owns only where the panel sits and when the
 * campaign-page route gate lets it through. The browser proof is
 * e2e/party-panel-map.spec.ts. Below md the beside-map panel is
 * hidden with the sidebar (#356, decided on #356: "hidden on phones
 * with the sidebar"), so the map keeps its full width on phones.
 */

interface MockCharacter {
  uid: string;
  name: string;
  isActive: boolean;
  stats: Record<string, number>;
}

const mockState = {
  rules: {
    stats: {
      edge: { label: "edge" },
      heart: { label: "heart" },
    } as Record<string, { label: string }>,
  },
  campaigns: {
    currentCampaign: {
      characters: {
        characterMap: {
          alda: {
            uid: "player-1",
            name: "Alda",
            isActive: true,
            stats: { edge: 3, heart: 2 },
          },
          borin: {
            uid: "player-2",
            name: "Borin",
            isActive: true,
            stats: { edge: 2, heart: 2 },
          },
        } as Record<string, MockCharacter>,
      },
    },
  },
  characters: {
    currentCharacter: {
      currentCharacterId: undefined as string | undefined,
      currentCharacter: undefined,
    },
  },
  worlds: {
    currentWorld: {
      currentWorldLocations: {
        updateLocation: () => Promise.resolve(),
        deleteLocation: () => Promise.resolve(),
        uploadLocationImage: () => Promise.resolve(),
        removeLocationImage: () => Promise.resolve(),
        updateLocationCharacterBond: () => Promise.resolve(),
        openTab: "sub-locations",
        setLocationTab: () => {},
      },
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof mockState) => unknown) =>
    selector(mockState),
}));
vi.mock("stores/world/currentWorld/locations/useListenToCurrentLocation", () => ({
  useListenToCurrentLocation: () => {},
}));
vi.mock("components/features/worlds/useWorldPermissions", () => ({
  useWorldPermissions: () => ({
    showGMFields: false,
    showGMTips: false,
    isGuidedGame: false,
  }),
}));
vi.mock("hooks/useRulesetProfile", () => ({
  useRulesetProfile: () => ({ world: { locationConfigKey: "ironlands" } }),
}));
vi.mock("providers/SnackbarProvider", () => ({
  useSnackbar: () => ({ error: () => {} }),
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => () => Promise.resolve(),
}));
vi.mock("../LocationMap", () => ({
  LocationMap: () => <div data-testid="location-map-stub" />,
}));
vi.mock("../../common/PageWithImage", () => ({
  PageWithImage: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("../LocationBreadcrumbs", () => ({
  LocationBreadcrumbs: () => null,
}));
vi.mock("components/shared/DebouncedOracleInput", () => ({
  DebouncedOracleInput: () => <div />,
}));
vi.mock("components/shared/RichTextEditor/RtcRichTextEditor", () => ({
  RtcRichTextEditor: () => null,
}));
vi.mock("components/features/worlds/BondsSection", () => ({
  BondsSection: () => null,
}));
vi.mock("../LocationNPCs", () => ({
  LocationNPCs: () => null,
}));
vi.mock("../LocationField", () => ({
  LocationField: () => null,
}));
vi.mock("../SubLocations", () => ({
  SubLocations: () => null,
}));
vi.mock("../MoveLocationDialog", () => ({
  MoveLocationDialog: () => null,
}));

import { OpenLocation } from "../OpenLocation";

const theme = createTheme();

/**
 * Width-aware matchMedia stub (the ChatTab.test.tsx pattern): MUI
 * answers useMediaQuery from the query string, so parsing the
 * min/max width out of it simulates a viewport. 1400 is a wide
 * desktop (md and up), 390 a phone (below md).
 */
function mockViewport(width: number) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const minWidth = query.match(/min-width:\s*([\d.]+)px/);
      const maxWidth = query.match(/max-width:\s*([\d.]+)px/);
      let matches = true;
      if (minWidth) {
        matches = width >= parseFloat(minWidth[1]);
      } else if (maxWidth) {
        matches = width <= parseFloat(maxWidth[1]);
      }
      return {
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      };
    },
  });
}

describe("OpenLocation party panel (#340)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    // Wide viewport by default: md and up, where the panel shows.
    mockViewport(1400);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function renderAt(pathname: string, showMap = true) {
    const location = {
      id: "location-1",
      name: "Test Location",
      showMap,
      type: undefined,
      icon: undefined,
      imageUrl: undefined,
      characterBonds: {},
      sharedWithPlayers: true,
    } as unknown as LocationWithGMProperties;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[pathname]}>
            <OpenLocation
              worldId={"world-1"}
              locationId={"location-1"}
              location={location}
              closeLocation={() => {}}
              openNPCTab={() => {}}
            />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    return container;
  }

  function partyPanel(view: HTMLElement) {
    return view.querySelector<HTMLElement>('[data-testid="party-panel"]');
  }

  it("shows the party panel beside the map on the campaign page, with the campaign's characters", () => {
    const view = renderAt("/campaigns/campaign-1");

    const panel = partyPanel(view);
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain("Alda");
    expect(panel?.textContent).toContain("Borin");

    const mapStub = view.querySelector('[data-testid="location-map-stub"]');
    expect(mapStub).not.toBeNull();
    // Beside, not elsewhere: the panel follows the map in the same
    // row of the open location view.
    const order =
      mapStub?.compareDocumentPosition(panel as Node) ??
      Node.DOCUMENT_POSITION_PRECEDING;
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel?.parentElement?.contains(mapStub ?? null)).toBe(true);
  });

  it("shows no party panel beside the map on a world opened on its own page", () => {
    const view = renderAt("/worlds/world-1");

    expect(view.querySelector('[data-testid="location-map-stub"]')).not.toBeNull();
    expect(partyPanel(view)).toBeNull();
  });

  it("shows no party panel beside the map on a character sheet's world tab", () => {
    const view = renderAt("/characters/alda");

    expect(view.querySelector('[data-testid="location-map-stub"]')).not.toBeNull();
    expect(partyPanel(view)).toBeNull();
  });

  it("hides the party panel beside the map below md on a phone, with the sidebar (#356)", () => {
    mockViewport(390);
    const view = renderAt("/campaigns/campaign-1");

    expect(view.querySelector('[data-testid="location-map-stub"]')).not.toBeNull();
    expect(partyPanel(view)).toBeNull();
  });

  it("shows no party panel when the location's map is not open, even on the campaign page", () => {
    const view = renderAt("/campaigns/campaign-1", false);

    expect(partyPanel(view)).toBeNull();
  });
});
