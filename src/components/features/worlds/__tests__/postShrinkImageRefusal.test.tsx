/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";
import type { ReactNode } from "react";

// Seam under test: the world image pickers (ticket #464). A file that fits
// the picker's own selection cap goes to the upload handler; when the
// upload then refuses it because the shrunk image is still over the limit
// (the shared refusal thrown by uploadWorldImageFile), the picker must show
// that refusal naming the limit instead of swallowing the rejection. The
// store/snackbar boundaries are mocked; the picker components are real.

const snackbarError = vi.fn();
const uploadLocationImage = vi.fn(() => Promise.resolve());
const uploadLoreImage = vi.fn(() => Promise.resolve());
const uploadNPCImage = vi.fn(() => Promise.resolve());
const uploadLocationMapBackground = vi.fn(() => Promise.resolve());

const resolved = () => Promise.resolve();

const state = {
  rules: { baseRuleset: { _id: "classic", title: "Ironsworn" } },
  auth: { uid: "user-1" },
  appState: {
    screenReaderAnnouncement: undefined as string | undefined,
    screenReaderAnnouncementId: 0,
  },
  campaigns: {
    currentCampaign: {
      currentCampaign: undefined as
        | { type?: string; gmIds?: string[]; characters?: unknown[] }
        | undefined,
    },
  },
  characters: {
    currentCharacter: {
      currentCharacter: { name: "Kira", campaignId: undefined },
      currentCharacterId: "character-1",
      updateCurrentCharacter: vi.fn(() => resolved()),
      updateCurrentCharacterPortrait: vi.fn(() => resolved()),
      removeCurrentCharacterPortrait: vi.fn(() => resolved()),
    },
    characterPortraitMap: {} as Record<string, { url?: string }>,
  },
  worlds: {
    currentWorld: {
      currentWorld: undefined as { ownerIds: string[] } | undefined,
      currentWorldLocations: {
        locationMap: {},
        openTab: "notes",
        setLocationTab: vi.fn(),
        updateLocation: vi.fn(() => resolved()),
        updateLocationGMNotes: vi.fn(() => resolved()),
        updateLocationNotes: vi.fn(() => resolved()),
        deleteLocation: vi.fn(() => resolved()),
        updateLocationCharacterBond: vi.fn(() => resolved()),
        uploadLocationImage,
        removeLocationImage: vi.fn(() => resolved()),
        uploadLocationMapBackground,
        removeLocationMapBackground: vi.fn(() => resolved()),
      },
      currentWorldLore: {
        updateLore: vi.fn(() => resolved()),
        updateLoreGMNotes: vi.fn(() => resolved()),
        deleteLore: vi.fn(() => resolved()),
        uploadLoreImage,
        removeLoreImage: vi.fn(() => resolved()),
      },
      currentWorldNPCs: {
        updateNPC: vi.fn(() => resolved()),
        deleteNPC: vi.fn(() => resolved()),
        uploadNPCImage,
        removeNPCImage: vi.fn(() => resolved()),
        updateNPCGMProperties: vi.fn(() => resolved()),
        updateNPCGMNotes: vi.fn(() => resolved()),
        updateNPCCharacterBond: vi.fn(() => resolved()),
        updateNPCCharacterBondValue: vi.fn(() => resolved()),
        updateNPCCharacterConnection: vi.fn(() => resolved()),
      },
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));
vi.mock("providers/SnackbarProvider", () => ({
  useSnackbar: () => ({
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: (message: string) => snackbarError(message),
  }),
  SnackbarProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("providers/SnackbarProvider/useSnackbar", () => ({
  useSnackbar: () => ({
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: (message: string) => snackbarError(message),
  }),
  createInfoSnackbar: vi.fn(),
  createSuccessSnackbar: vi.fn(),
  createWarningSnackbar: vi.fn(),
  createErrorSnackbar: (message: string) => snackbarError(message),
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => () => Promise.resolve(),
  ConfirmProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("stores/world/currentWorld/locations/useListenToCurrentLocation", () => ({
  useListenToCurrentLocation: () => {},
}));
vi.mock("stores/world/currentWorld/lore/useListenToCurrentLoreDocument", () => ({
  useListenToCurrentLoreDocument: () => {},
}));
vi.mock("stores/world/currentWorld/npcs/useListenToCurrentNPC", () => ({
  useListenToCurrentNPC: () => {},
}));
vi.mock("components/shared/RichTextEditor/RtcRichTextEditor", () => ({
  RtcRichTextEditor: () => null,
}));
vi.mock("components/shared/DebouncedOracleInput", () => ({
  DebouncedOracleInput: () => null,
}));
vi.mock("components/features/worlds/BondsSection", () => ({
  BondsSection: () => null,
}));
vi.mock("components/features/worlds/Locations/LocationMap", () => ({
  LocationMap: () => null,
}));
vi.mock("components/features/worlds/Locations/LocationNPCs", () => ({
  LocationNPCs: () => null,
}));
vi.mock("components/features/worlds/Locations/SubLocations", () => ({
  SubLocations: () => null,
}));
vi.mock("components/features/worlds/Locations/MoveLocationDialog", () => ({
  MoveLocationDialog: () => null,
}));
vi.mock("components/features/worlds/Locations/LocationBreadcrumbs", () => ({
  LocationBreadcrumbs: () => null,
}));
vi.mock("components/features/worlds/Locations/LocationField", () => ({
  LocationField: () => null,
}));

import { MapOverflowOptionsMenu } from "components/features/worlds/Locations/LocationMap/MapOverflowOptionsMenu";
import { OpenLocation } from "components/features/worlds/Locations/OpenLocation";
import { OpenLore } from "components/features/worlds/Lore/OpenLore";
import { OpenNPC } from "components/features/worlds/NPCSection/OpenNPC";
import { MapBackgroundImageFit, MapStrokeColors } from "types/Locations.type";

const grey = {
  light: "#666",
  main: "#444",
  dark: "#222",
  contrastText: "#fff",
};
const theme = createTheme({
  palette: {
    darkGrey: grey,
    background: {
      paperInlay: "#eee",
      paperInlayDarker: "#ddd",
      mapBackground: "#ccc",
    },
  },
  fontFamilyTitle: "serif",
});

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The refusal uploadWorldImageFile throws when the shrunk image is still
// over the limit (imageSizeError in api-calls/storage/imageLimits).
const OVER_LIMIT_MESSAGE = "Image must be smaller than 10 MB in size.";

function fittingFile(name = "pic.png"): File {
  return new File(["x"], name, { type: "image/png" });
}

describe("post-shrink over-limit refusals in the world image pickers", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  function render(node: ReactNode) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>{node}</MemoryRouter>
        </ThemeProvider>
      );
    });
    return container;
  }

  function pickFile(input: HTMLInputElement, file: File) {
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  async function flushUploads() {
    await act(async () => {});
  }

  function fileInputIn(scope: ParentNode): HTMLInputElement {
    const input = scope.querySelector('input[type="file"]');
    if (!input) {
      throw new Error("no file input");
    }
    return input as HTMLInputElement;
  }

  // The world pages open the shared image editor from the header's
  // add/change-image button; its icon is the only file-picker button there.
  function openImageEditor(view: HTMLDivElement) {
    const svg = view.querySelector('svg[data-testid="AddPhotoAlternateIcon"]');
    const button = svg?.closest("button");
    if (!button) {
      throw new Error("no add-image button");
    }
    act(() => {
      button.click();
    });
  }

  it("the map overflow menu shows the refusal when the shrunk background is still over the limit", async () => {
    uploadLocationMapBackground.mockRejectedValueOnce(
      new Error(OVER_LIMIT_MESSAGE)
    );
    const view = render(
      <MapOverflowOptionsMenu
        locationId={"location-1"}
        hasBackgroundImage={false}
        mapStrokeColor={MapStrokeColors.Dark}
        mapBackgroundImageFit={MapBackgroundImageFit.Contain}
      />
    );

    const file = fittingFile("map.png");
    pickFile(fileInputIn(view), file);
    await flushUploads();

    expect(uploadLocationMapBackground).toHaveBeenCalledWith(
      "location-1",
      file
    );
    expect(snackbarError).toHaveBeenCalledWith(OVER_LIMIT_MESSAGE);
  });

  it("the location page shows the refusal when its shrunk image is still over the limit", async () => {
    uploadLocationImage.mockRejectedValueOnce(new Error(OVER_LIMIT_MESSAGE));
    const view = render(
      <OpenLocation
        worldId={"world-1"}
        locationId={"location-1"}
        location={{
          name: "Haven",
          sharedWithPlayers: true,
          updatedDate: new Date(1),
          createdDate: new Date(1),
          showMap: false,
        }}
        closeLocation={() => {}}
        openNPCTab={() => {}}
      />
    );
    openImageEditor(view);

    pickFile(fileInputIn(document.body), fittingFile());
    await flushUploads();

    expect(snackbarError).toHaveBeenCalledWith(OVER_LIMIT_MESSAGE);
  });

  it("the lore page shows the refusal when its shrunk image is still over the limit", async () => {
    uploadLoreImage.mockRejectedValueOnce(new Error(OVER_LIMIT_MESSAGE));
    const view = render(
      <OpenLore
        worldId={"world-1"}
        loreId={"lore-1"}
        lore={{
          name: "Signal",
          sharedWithPlayers: true,
          tags: [],
          updatedDate: new Date(1),
          createdDate: new Date(1),
        }}
        closeLore={() => {}}
        tagList={[]}
      />
    );
    openImageEditor(view);

    pickFile(fileInputIn(document.body), fittingFile());
    await flushUploads();

    expect(snackbarError).toHaveBeenCalledWith(OVER_LIMIT_MESSAGE);
  });

  it("the NPC page shows the refusal when its shrunk image is still over the limit", async () => {
    uploadNPCImage.mockRejectedValueOnce(new Error(OVER_LIMIT_MESSAGE));
    const view = render(
      <OpenNPC
        worldId={"world-1"}
        npcId={"npc-1"}
        locations={{}}
        npc={{
          name: "Rival",
          sharedWithPlayers: true,
          updatedDate: new Date(1),
          createdDate: new Date(1),
        }}
        closeNPC={() => {}}
      />
    );
    openImageEditor(view);

    pickFile(fileInputIn(document.body), fittingFile());
    await flushUploads();

    expect(snackbarError).toHaveBeenCalledWith(OVER_LIMIT_MESSAGE);
  });

  it("the map overflow menu does not show a raw non-size upload failure", async () => {
    uploadLocationMapBackground.mockRejectedValueOnce(
      new Error("storage down")
    );
    const view = render(
      <MapOverflowOptionsMenu
        locationId={"location-1"}
        hasBackgroundImage={false}
        mapStrokeColor={MapStrokeColors.Dark}
        mapBackgroundImageFit={MapBackgroundImageFit.Contain}
      />
    );

    pickFile(fileInputIn(view), fittingFile("map.png"));
    await flushUploads();

    expect(snackbarError).not.toHaveBeenCalledWith("storage down");
    expect(snackbarError).not.toHaveBeenCalled();
  });
});
