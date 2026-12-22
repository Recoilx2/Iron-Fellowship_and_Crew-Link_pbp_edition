/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";
import type { ReactNode } from "react";

// Seam under test: the image pickers a user picks a world, location, NPC,
// lore or portrait image in. An over-limit file (default cap 10 MB here)
// must be refused by the picker itself, with the shared message naming the
// limit, and must never reach the upload handler. A file that fits goes
// through. The upload/store/snackbar boundaries are mocked; the picker
// components (and the page shells that hand them uploaded files) are real.

const snackbarError = vi.fn();
const uploadLocationImage = vi.fn(() => Promise.resolve());
const uploadLoreImage = vi.fn(() => Promise.resolve());
const uploadNPCImage = vi.fn(() => Promise.resolve());
const uploadLocationMapBackground = vi.fn(() => Promise.resolve());
const handleImageUpload = vi.fn();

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
// Heavy neighbours the pages only hand an image to or render beside it:
// the picker behaviour under test is in the pages and the dialogs.
vi.mock("components/shared/RichTextEditor/RtcRichTextEditor", () => ({
  RtcRichTextEditor: () => null,
}));
vi.mock("components/shared/DebouncedOracleInput", () => ({
  DebouncedOracleInput: () => null,
}));
vi.mock("components/features/worlds/BondsSection", () => ({
  BondsSection: () => null,
}));
vi.mock(
  "components/features/worlds/Locations/LocationMap",
  () => ({ LocationMap: () => null })
);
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
vi.mock("react-avatar-editor", () => ({
  default: () => <div data-testid="avatar-editor" />,
}));

import { ImageEditorDialog } from "components/features/worlds/common/ImageEditorDialog";
import { MapOverflowOptionsMenu } from "components/features/worlds/Locations/LocationMap/MapOverflowOptionsMenu";
import { OpenLocation } from "components/features/worlds/Locations/OpenLocation";
import { OpenLore } from "components/features/worlds/Lore/OpenLore";
import { OpenNPC } from "components/features/worlds/NPCSection/OpenNPC";
import { PortraitUploaderDialog } from "components/features/characters/PortraitUploaderDialog/PortraitUploaderDialog";
import { ChangeNamePortraitDialog } from "pages/Character/CharacterSheetPage/components/CharacterSettings/ChangeNamePortraitDialog";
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

const MB = 1024 * 1024;
const OVER_LIMIT_MESSAGE = "Image must be smaller than 10 MB in size.";

function oversizedFile(): File {
  const file = new File(["x"], "huge.png", { type: "image/png" });
  Object.defineProperty(file, "size", { value: 11 * MB });
  return file;
}

function smallFile(name = "pic.png"): File {
  return new File(["x"], name, { type: "image/png" });
}

describe("image pickers refuse over-limit files", () => {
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

  function expectRefused(upload: ReturnType<typeof vi.fn>) {
    expect(snackbarError).toHaveBeenCalledWith(OVER_LIMIT_MESSAGE);
    expect(upload).not.toHaveBeenCalled();
  }

  it("the shared image editor refuses an over-limit file and accepts a fitting one", () => {
    render(
      <ImageEditorDialog
        name={"Haven"}
        open={true}
        onClose={() => {}}
        handleImageUpload={handleImageUpload}
        handleIconSelection={() => {}}
        handleRemove={() => Promise.resolve()}
      />
    );
    const input = fileInputIn(document.body);

    pickFile(input, oversizedFile());
    expectRefused(handleImageUpload);

    const fitting = smallFile();
    pickFile(input, fitting);
    expect(handleImageUpload).toHaveBeenCalledWith(fitting);
  });

  it("the map overflow menu refuses an over-limit background and accepts a fitting one", () => {
    const view = render(
      <MapOverflowOptionsMenu
        locationId={"location-1"}
        hasBackgroundImage={false}
        mapStrokeColor={MapStrokeColors.Dark}
        mapBackgroundImageFit={MapBackgroundImageFit.Contain}
      />
    );

    pickFile(fileInputIn(view), oversizedFile());
    expectRefused(uploadLocationMapBackground);

    const fitting = smallFile();
    pickFile(fileInputIn(view), fitting);
    expect(uploadLocationMapBackground).toHaveBeenCalledWith(
      "location-1",
      fitting
    );
  });

  it("the location page refuses an over-limit image and accepts a fitting one", () => {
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

    pickFile(fileInputIn(document.body), oversizedFile());
    expectRefused(uploadLocationImage);

    const fitting = smallFile();
    pickFile(fileInputIn(document.body), fitting);
    expect(uploadLocationImage).toHaveBeenCalledWith("location-1", fitting);
  });

  it("the lore page refuses an over-limit image and accepts a fitting one", () => {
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

    pickFile(fileInputIn(document.body), oversizedFile());
    expectRefused(uploadLoreImage);

    const fitting = smallFile();
    pickFile(fileInputIn(document.body), fitting);
    expect(uploadLoreImage).toHaveBeenCalledWith("lore-1", fitting);
  });

  it("the NPC page refuses an over-limit image and accepts a fitting one", () => {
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

    pickFile(fileInputIn(document.body), oversizedFile());
    expectRefused(uploadNPCImage);

    const fitting = smallFile();
    pickFile(fileInputIn(document.body), fitting);
    expect(uploadNPCImage).toHaveBeenCalledWith("npc-1", fitting);
  });

  it("the portrait uploader refuses an over-limit file with the shared message", () => {
    render(
      <PortraitUploaderDialog
        open={true}
        handleClose={() => {}}
        handleUpload={() => Promise.resolve()}
      />
    );

    pickFile(fileInputIn(document.body), oversizedFile());
    expect(snackbarError).toHaveBeenCalledWith(OVER_LIMIT_MESSAGE);
    expect(document.body.querySelector('[data-testid="avatar-editor"]')).toBeNull();

    pickFile(fileInputIn(document.body), smallFile());
    expect(
      document.body.querySelector('[data-testid="avatar-editor"]')
    ).not.toBeNull();
  });

  it("the character portrait dialog refuses an over-limit file with the shared message", () => {
    render(<ChangeNamePortraitDialog open={true} onClose={() => {}} />);

    pickFile(fileInputIn(document.body), oversizedFile());
    expect(snackbarError).toHaveBeenCalledWith(OVER_LIMIT_MESSAGE);
    expect(document.body.querySelector('[data-testid="avatar-editor"]')).toBeNull();

    pickFile(fileInputIn(document.body), smallFile());
    expect(
      document.body.querySelector('[data-testid="avatar-editor"]')
    ).not.toBeNull();
  });
});
