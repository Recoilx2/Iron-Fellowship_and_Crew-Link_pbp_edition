/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import { presetsFor } from "functions/contentFilter";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the one hook the campaign pickers read their content
// filter through (#648). The store container is replaced, not the code
// under test: the real selectors and contentFilterPresetSource run
// against this state.

interface TestCampaign {
  rulesetId?: string;
  contentFilter?: { presetId?: string; lines?: string[] };
}

const state = {
  campaigns: {
    currentCampaign: {
      currentCampaignId: null as string | null,
      currentCampaign: null as TestCampaign | null,
    },
    campaignMap: {} as Record<string, TestCampaign>,
  },
  rules: {
    loadedRulesetId: "starforged",
    baseRuleset: undefined as unknown,
    expansionPackages: [] as unknown[],
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

import { useCampaignContentFilter } from "../useCampaignContentFilter";

type Reads = ReturnType<typeof useCampaignContentFilter>;

let reads: Reads | undefined;

function Probe(props: {
  campaignIdOverride?: string;
  includeExpansionPackages?: boolean;
}) {
  reads = useCampaignContentFilter(props);
  return null;
}

function currentReads(): Reads {
  if (!reads) {
    throw new Error("the probe did not render");
  }
  return reads;
}

function renderProbe(props: {
  campaignIdOverride?: string;
  includeExpansionPackages?: boolean;
}): { root: Root; container: HTMLDivElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(Probe, props));
  });
  return { root, container };
}

function unmountProbe(root: Root, container: HTMLDivElement) {
  act(() => root.unmount());
  container.remove();
  reads = undefined;
}

// Invented packages: ids and tag namespaces follow
// docs/research/playset-tags.md.
const plainAsset = {
  _id: "asset:invented/path/woodcutter",
  type: "asset",
  tags: { invented: { region: "iron lands" } },
};

const supernaturalAsset = {
  _id: "asset:invented/path/seer",
  type: "asset",
  tags: { _core: { supernatural: true } },
};

function packageWith(contents: Record<string, unknown>) {
  return {
    _id: "starforged",
    assets: { collection: { contents } },
  };
}

const basePackage = packageWith({ a: plainAsset });
const basePackageWithSupernatural = packageWith({ b: supernaturalAsset });
const expansionWithSupernatural = {
  _id: "test-expansion",
  assets: { collection: { contents: { b: supernaturalAsset } } },
};

function offeredPresetIds(reads: Reads): string[] {
  return presetsFor(reads.presetSource).map((preset) => preset.id);
}

describe("useCampaignContentFilter", () => {
  beforeEach(() => {
    state.campaigns.currentCampaign = {
      currentCampaignId: null,
      currentCampaign: null,
    };
    state.campaigns.campaignMap = {};
    state.rules.loadedRulesetId = "starforged";
    state.rules.baseRuleset = undefined;
    state.rules.expansionPackages = [];
  });

  afterEach(() => {
    reads = undefined;
  });

  it("reads the current campaign's filter and checks its preset against the loaded package", () => {
    const filter = { presetId: "no-supernatural" };
    state.campaigns.currentCampaign = {
      currentCampaignId: "campaign-1",
      currentCampaign: { rulesetId: "starforged", contentFilter: filter },
    };
    state.rules.baseRuleset = basePackageWithSupernatural;

    const { root, container } = renderProbe({});
    try {
      expect(currentReads().contentFilter).toBe(filter);
      // The campaign's ruleset is the loaded one, so the loaded package
      // decides: its content carries the supernatural tag.
      expect(offeredPresetIds(currentReads())).toContain("no-supernatural");
    } finally {
      unmountProbe(root, container);
    }
  });

  it("reads the override campaign's filter and ruleset, not the current campaign's", () => {
    // Both directions, or a create page opened from one campaign would
    // read another campaign's filter (#681).
    const currentFilter = { lines: ["!asset:**"] };
    const overrideFilter = { presetId: "no-supernatural" };
    state.campaigns.currentCampaign = {
      currentCampaignId: "campaign-2",
      currentCampaign: { rulesetId: "starforged", contentFilter: currentFilter },
    };
    state.campaigns.campaignMap = {
      "campaign-1": { rulesetId: "starforged", contentFilter: overrideFilter },
    };
    state.rules.baseRuleset = basePackageWithSupernatural;

    const withOverride = renderProbe({ campaignIdOverride: "campaign-1" });
    try {
      expect(currentReads().contentFilter).toBe(overrideFilter);
    } finally {
      unmountProbe(withOverride.root, withOverride.container);
    }

    const withoutOverride = renderProbe({});
    try {
      expect(currentReads().contentFilter).toBe(currentFilter);
    } finally {
      unmountProbe(withoutOverride.root, withoutOverride.container);
    }
  });

  it("falls back to the campaign's ruleset id while another ruleset is loaded", () => {
    state.campaigns.currentCampaign = {
      currentCampaignId: "campaign-1",
      currentCampaign: { rulesetId: "starforged" },
    };
    state.rules.loadedRulesetId = "classic";
    state.rules.baseRuleset = { _id: "classic", assets: {} };

    const { root, container } = renderProbe({});
    try {
      // The loaded package is another ruleset's, so it must not vouch
      // for this campaign's preset; the campaign's own package id
      // decides, and a shipped Starforged id still offers its presets.
      expect(offeredPresetIds(currentReads())).toEqual([
        "recommended-for-sundered-isles",
        "no-supernatural",
        "no-technological",
      ]);
    } finally {
      unmountProbe(root, container);
    }
  });

  it("offers nothing with no campaign and no package loaded", () => {
    state.rules.loadedRulesetId = "";
    const { root, container } = renderProbe({});
    try {
      expect(currentReads().contentFilter).toBeUndefined();
      expect(offeredPresetIds(currentReads())).toEqual([]);
    } finally {
      unmountProbe(root, container);
    }
  });

  it("scans the enabled expansions' content only when asked to", () => {
    // #681 made the preset source merge the enabled expansions' content
    // for the call sites that pass them; the others still read the base
    // package alone, and this hook keeps each caller's behaviour.
    state.campaigns.currentCampaign = {
      currentCampaignId: "campaign-1",
      currentCampaign: { rulesetId: "starforged" },
    };
    state.rules.baseRuleset = basePackage;
    state.rules.expansionPackages = [expansionWithSupernatural];

    const baseOnly = renderProbe({});
    try {
      // The base package alone carries no supernatural tag.
      expect(offeredPresetIds(currentReads())).toEqual([]);
    } finally {
      unmountProbe(baseOnly.root, baseOnly.container);
    }

    const withExpansions = renderProbe({ includeExpansionPackages: true });
    try {
      // The expansion's supernatural tag offers the preset whose lines
      // test it.
      expect(offeredPresetIds(currentReads())).toContain("no-supernatural");
    } finally {
      unmountProbe(withExpansions.root, withExpansions.container);
    }
  });
});
