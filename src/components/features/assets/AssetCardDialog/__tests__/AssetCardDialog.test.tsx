/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider } from "@mui/material";
import type { Datasworn } from "@datasworn-community/core";
import type { CampaignDocument } from "api-calls/campaign/_campaign.type";
import { getTheme } from "providers/ThemeProvider/themes";
import { ThemeType, Themes } from "providers/ThemeProvider/themes/theme.types";
import { useStore } from "stores/store";
import { parseAssetsIntoMaps } from "stores/rules/helpers/parseAssetsIntoMaps";
import { AssetCard } from "components/features/assets/AssetCard/AssetCard";
import { AssetCardDialog } from "../AssetCardDialog";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = getTheme(Themes.Sunset, ThemeType.Light);

// Width-aware matchMedia stub (the ChatTab.test.tsx pattern): MUI
// answers useMediaQuery from the query string.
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

// Seam under test: the real asset picker dialog (#374). A campaign on
// a copied (user) ruleset — catalogue id is a generated uuid, not a
// Datasworn package id — with the no-supernatural preset offers no
// supernatural asset in the picker, while the plain asset remains.
const supernaturalAsset = {
  _id: "asset:invented/path/seer",
  name: "Seer",
  type: "asset",
  abilities: [],
  tags: { _core: { supernatural: true } },
} as unknown as Datasworn.Asset;

const plainAsset = {
  _id: "asset:invented/path/woodcutter",
  name: "Woodcutter",
  type: "asset",
  abilities: [],
  tags: { invented: { region: "iron lands" } },
} as unknown as Datasworn.Asset;

const pathCollection = {
  _id: "asset_collection:invented/path",
  name: "Path Assets",
  type: "asset_collection",
  contents: {
    [supernaturalAsset._id]: supernaturalAsset,
    [plainAsset._id]: plainAsset,
  },
} as unknown as Datasworn.AssetCollection;

const copiedRulesetId = "b8f3e2a4-1234-4abc-9def-0123456789ab";

// The loaded package for the copy: its content keeps the original's
// supernatural tags, which is what offers the preset.
const loadedPackage = {
  _id: "starforged",
  assets: {
    collection: {
      contents: { [supernaturalAsset._id]: supernaturalAsset },
    },
  },
} as unknown as Datasworn.Ruleset;

const campaign: CampaignDocument = {
  name: "Copied ruleset campaign",
  users: [],
  characters: [],
  rulesetId: copiedRulesetId,
  contentFilter: { presetId: "no-supernatural" },
};

describe("AssetCardDialog with a copied ruleset's campaign (#374)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    mockViewport(1400);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    useStore.setState((store) => {
      store.rules.loadedRulesetId = "";
      store.rules.baseRuleset = undefined;
      store.rules.rulesetSettings = {};
      store.rules.assetMaps = {
        assetCollectionMap: {},
        nonReplacedAssetCollectionMap: {},
        assetMap: {},
      };
      store.campaigns.campaignMap = {};
      store.campaigns.currentCampaign.currentCampaign = undefined;
    });
  });

  function renderDialog(retiredAssetIds: string[] = []): void {
    useStore.setState((store) => {
      store.rules.loadedRulesetId = copiedRulesetId;
      store.rules.baseRuleset = loadedPackage;
      store.rules.rulesetSettings = { retiredAssets: retiredAssetIds };
      store.rules.assetMaps = parseAssetsIntoMaps(
        { [pathCollection._id]: pathCollection },
        {},
      );
      store.campaigns.campaignMap = { "campaign-1": campaign };
      store.campaigns.currentCampaign.currentCampaign = campaign;
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <AssetCardDialog
            open
            handleClose={() => {}}
            handleAssetSelection={() => {}}
            campaignId="campaign-1"
          />
        </ThemeProvider>,
      );
    });
  }

  it("offers no supernatural asset under the preset, and still offers the plain one", () => {
    renderDialog();

    expect(
      document.querySelector('[aria-label="Select: Woodcutter"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[aria-label="Select: Seer"]'),
    ).toBeNull();
    expect(document.body.textContent).not.toContain("Seer");
  });

  // Seam: the retired-assets picker skip (#772, #740's "filters choices
  // only"). The dialog offers no retired asset, while a holder's own
  // card — the sheet's AssetCard, resolved by id from the untouched
  // asset map — still shows it.
  it("offers no retired asset, and still shows a holder's own retired asset", () => {
    renderDialog([plainAsset._id]);

    expect(
      document.querySelector('[aria-label="Select: Woodcutter"]'),
    ).toBeNull();
    expect(document.body.textContent).not.toContain("Woodcutter");

    const cardContainer = document.createElement("div");
    document.body.appendChild(cardContainer);
    const cardRoot = createRoot(cardContainer);
    act(() => {
      cardRoot.render(
        <ThemeProvider theme={theme}>
          <AssetCard assetId={plainAsset._id} disabled />
        </ThemeProvider>,
      );
    });
    expect(cardContainer.textContent).toContain("Woodcutter");
    act(() => cardRoot.unmount());
    cardContainer.remove();
  });
});
