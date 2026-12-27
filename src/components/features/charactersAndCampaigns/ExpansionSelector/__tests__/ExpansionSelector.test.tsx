/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { Datasworn } from "@datasworn-community/core";
import { PackageTypes } from "api-calls/homebrew/_homebrewCollection.type";
import type { HomebrewEntry } from "stores/homebrew/homebrew.slice.type";
import { useStore } from "stores/store";
import { ExpansionSelector } from "../ExpansionSelector";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

function homebrewEntry(
  id: string,
  title: string,
  rulesetId: string,
): HomebrewEntry {
  return {
    base: {
      type: PackageTypes.Expansion,
      id,
      title,
      editors: ["user-1"],
      creator: "user-1",
      rulesetId,
    },
  };
}

describe("ExpansionSelector", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    useStore.setState((store) => {
      store.homebrew.collections = {};
      store.homebrew.sortedHomebrewCollectionIds = [];
      store.rules.loadedRulesetId = "";
      store.rules.baseRuleset = undefined;
    });
  });

  function renderSelector(
    dataswornRulesetId?: string,
    catalogueRulesetId?: string,
  ): string {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ExpansionSelector
            catalogueRulesetId={catalogueRulesetId}
            dataswornRulesetId={dataswornRulesetId}
            enabledExpansionMap={{}}
            toggleEnableExpansion={vi.fn()}
          />
        </ThemeProvider>,
      );
    });
    return container.textContent ?? "";
  }

  it("given starforged, lists Starforged's expansions and none of Ironsworn's", () => {
    // The store still holds the classic ruleset: the selector must follow
    // the ruleset it is given, not the site's loaded one.
    useStore.setState((store) => {
      store.rules.loadedRulesetId = "classic";
      store.rules.baseRuleset = {
        _id: "classic",
        title: "Ironsworn",
      } as Datasworn.Ruleset;
      store.homebrew.collections = {
        "sf-homebrew": homebrewEntry(
          "sf-homebrew",
          "Starforged Homebrew",
          "starforged",
        ),
        "classic-homebrew": homebrewEntry(
          "classic-homebrew",
          "Classic Homebrew",
          "classic",
        ),
      };
      store.homebrew.sortedHomebrewCollectionIds = [
        "sf-homebrew",
        "classic-homebrew",
      ];
    });

    const text = renderSelector("starforged");

    expect(text).toContain("Sundered Isles");
    expect(text).toContain("Starsmith Expanded Oracles");
    expect(text).toContain("Starforged Homebrew");
    expect(text).not.toContain("Ironsworn: Delve");
    expect(text).not.toContain("Ironsworn Lodestar");
    expect(text).not.toContain("Ironsmith");
    expect(text).not.toContain("Classic Homebrew");
  });

  it("given classic, lists Ironsworn's expansions and none of Starforged's", () => {
    useStore.setState((store) => {
      store.rules.loadedRulesetId = "starforged";
      store.rules.baseRuleset = {
        _id: "starforged",
        title: "Starforged",
      } as Datasworn.Ruleset;
    });

    const text = renderSelector("classic");

    expect(text).toContain("Ironsworn: Delve");
    expect(text).toContain("Ironsworn Lodestar");
    expect(text).toContain("Ironsmith");
    expect(text).not.toContain("Sundered Isles");
    expect(text).not.toContain("Starsmith Expanded Oracles");
  });

  it("given a user copy of classic, offers classic's expansions and homebrew filed under either id", () => {
    // The copy's catalogue id is its own, but its Datasworn id stays
    // `classic` (#272). Homebrew made under the built-in is filed by
    // that Datasworn id; homebrew made under the copy before #304 was
    // filed by the copy's catalogue id. Both are this ruleset's expansions.
    useStore.setState((store) => {
      store.homebrew.collections = {
        "builtin-homebrew": homebrewEntry(
          "builtin-homebrew",
          "Classic Filed Homebrew",
          "classic",
        ),
        "copy-homebrew": homebrewEntry(
          "copy-homebrew",
          "Copy Filed Homebrew",
          "user-copy-1",
        ),
        "sf-homebrew": homebrewEntry(
          "sf-homebrew",
          "Starforged Homebrew",
          "starforged",
        ),
      };
      store.homebrew.sortedHomebrewCollectionIds = [
        "builtin-homebrew",
        "copy-homebrew",
        "sf-homebrew",
      ];
    });

    const text = renderSelector("classic", "user-copy-1");

    expect(text).toContain("Ironsworn: Delve");
    expect(text).toContain("Classic Filed Homebrew");
    expect(text).toContain("Copy Filed Homebrew");
    expect(text).not.toContain("Starforged Homebrew");
    expect(text).not.toContain("Sundered Isles");
  });

  it("given no ruleset yet, offers nothing", () => {
    useStore.setState((store) => {
      store.homebrew.collections = {
        "classic-homebrew": homebrewEntry(
          "classic-homebrew",
          "Classic Homebrew",
          "classic",
        ),
      };
      store.homebrew.sortedHomebrewCollectionIds = ["classic-homebrew"];
    });

    const text = renderSelector(undefined, undefined);

    expect(text).not.toContain("Ironsworn: Delve");
    expect(text).not.toContain("Sundered Isles");
    expect(text).not.toContain("Classic Homebrew");
  });
});
