/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

URL.revokeObjectURL = vi.fn();

const getPlaysetImageUrl = vi.hoisted(() =>
  vi.fn(
    async (
      _playsetId: string,
      _itemId: string,
      filename: string
    ): Promise<string> => `blob:${filename}`
  )
);
vi.mock("api-calls/playsets/playsetImages", () => ({
  getPlaysetImageUrl,
}));

// The hexagon's ruleset profile only needs "no ruleset loaded yet".
type TestState = { rules: { baseRuleset: unknown } };
const state: TestState = { rules: { baseRuleset: undefined } };
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { PlaysetLocationMapPreview } from "../PlaysetLocationMapPreview";
import type { PlaysetLocationView } from "api-calls/playsets/_getRef";

const theme = createTheme();

function locationView(
  overrides: Record<string, unknown> = {}
): PlaysetLocationView {
  return {
    location: {
      id: "region-1",
      playset_id: "playset-1",
      name: "Harbour Region",
      parent_location_id: null,
      image_filenames: [],
      icon: null,
      shared_with_players: false,
      character_bonds: {},
      type: null,
      fields: null,
      map: null,
      map_rows: null,
      map_cols: null,
      map_hex_size: null,
      map_background_image_filename: null,
      map_background_image_fit: null,
      map_stroke_color: null,
      show_map: null,
      created_at: "2026-12-20T00:00:00.000Z",
      updated_at: "2026-12-20T00:00:00.000Z",
      ...overrides,
    },
    gmDetails: undefined,
    publicNote: undefined,
    gmOnlyNote: undefined,
  } as unknown as PlaysetLocationView;
}

describe("PlaysetLocationMapPreview", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function renderPreview(views: PlaysetLocationView[]) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetLocationMapPreview
            playsetId={"playset-1"}
            view={views[0]}
            views={views}
          />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  it("draws a location cell with its child's name label, its image and the path joining it", async () => {
    const region = locationView({
      map: {
        "0": {
          "0": { type: "path" },
          "1": { type: "location", locationIds: ["quay-1"] },
        },
      },
      map_rows: 1,
      map_cols: 2,
      map_hex_size: 20,
      map_background_image_filename: "map.png",
    });
    const quay = locationView({
      id: "quay-1",
      name: "Lantern Quay",
      parent_location_id: "region-1",
      image_filenames: ["quay.png"],
    });

    const view = await renderPreview([region, quay]);

    const preview = view.querySelector("svg[role='img']");
    expect(preview).not.toBeNull();

    // The child's name labels its hex, as on the world location map.
    const label = [...(preview?.querySelectorAll("text") ?? [])].find(
      (text) => text.textContent === "Lantern Quay"
    );
    expect(label).not.toBeUndefined();

    // The child's stored image fills its hex (the clipped cell image,
    // beside the map background image).
    const cellImage = preview?.querySelector("image[clip-path]");
    expect(cellImage?.getAttribute("href")).toBe("blob:quay.png");

    // The path cell beside it joins up to the location cell.
    expect(preview?.querySelector("line.path-line")).not.toBeNull();
  });

  it("labels an icon-only location cell with its name and draws no cell image", async () => {
    const region = locationView({
      map: { "0": { "0": { type: "location", locationIds: ["tower-1"] } } },
      map_rows: 1,
      map_cols: 1,
      map_hex_size: 20,
    });
    const tower = locationView({
      id: "tower-1",
      name: "Signal Tower",
      parent_location_id: "region-1",
      icon: { key: "GiCompass", color: "white" },
    });

    const view = await renderPreview([region, tower]);

    const preview = view.querySelector("svg[role='img']");
    const labels = [...(preview?.querySelectorAll("text") ?? [])].map(
      (text) => text.textContent
    );
    expect(labels).toEqual(["Signal Tower"]);
    expect(preview?.querySelector("image")).toBeNull();
  });

  it("labels a cell holding several locations with their count instead of their names", async () => {
    const region = locationView({
      map: {
        "0": { "0": { type: "location", locationIds: ["quay-1", "tower-1"] } },
      },
      map_rows: 1,
      map_cols: 1,
      map_hex_size: 20,
    });
    const quay = locationView({
      id: "quay-1",
      name: "Lantern Quay",
      parent_location_id: "region-1",
    });
    const tower = locationView({
      id: "tower-1",
      name: "Signal Tower",
      parent_location_id: "region-1",
    });

    const view = await renderPreview([region, quay, tower]);

    const preview = view.querySelector("svg[role='img']");
    const labels = [...(preview?.querySelectorAll("text") ?? [])].map(
      (text) => text.textContent
    );
    expect(labels).toEqual(["2 Locations"]);
  });
});
