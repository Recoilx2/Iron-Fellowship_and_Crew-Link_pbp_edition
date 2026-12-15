/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useForm } from "react-hook-form";
import { ThemeProvider, createTheme } from "@mui/material";
import type { Datasworn } from "@datasworn-community/core";
import { PackageTypes } from "api-calls/homebrew/_homebrewCollection.type";
import type { HomebrewEntry } from "stores/homebrew/homebrew.slice.type";
import { useStore } from "stores/store";
import type { Form } from "../../CharacterCreatePageContent";
import { ExpansionsAndHomebrew } from "../ExpansionsAndHomebrew";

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

function ExpansionsForm(props: { catalogueRulesetId?: string }) {
  const { control } = useForm<Form>({
    defaultValues: { enabledExpansionMap: {} },
  });
  return (
    <ExpansionsAndHomebrew
      control={control}
      catalogueRulesetId={props.catalogueRulesetId}
    />
  );
}

describe("ExpansionsAndHomebrew (character creation)", () => {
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
      store.rules.activeRulesetId = "";
      store.rules.baseRuleset = undefined;
    });
  });

  function renderSection(catalogueRulesetId?: string): string {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ExpansionsForm catalogueRulesetId={catalogueRulesetId} />
        </ThemeProvider>,
      );
    });
    return container.textContent ?? "";
  }

  function loadUserCopyOfClassic() {
    useStore.setState((store) => {
      store.rules.activeRulesetId = "user-copy-1";
      store.rules.baseRuleset = {
        _id: "classic",
        title: "Ironsworn",
      } as Datasworn.Ruleset;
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
  }

  it("offers a lone character created against its user copy only that ruleset's expansions", () => {
    loadUserCopyOfClassic();

    // Character creation passes the pick's catalogue id; the section
    // resolves it to the loaded package's Datasworn id (#303).
    const text = renderSection("user-copy-1");

    expect(text).toContain("Ironsworn: Delve");
    expect(text).toContain("Classic Filed Homebrew");
    expect(text).toContain("Copy Filed Homebrew");
    expect(text).not.toContain("Sundered Isles");
    expect(text).not.toContain("Starforged Homebrew");
  });

  it("offers nothing while a different ruleset is the loaded one", () => {
    loadUserCopyOfClassic();

    const text = renderSection("starforged");

    expect(text).not.toContain("Ironsworn: Delve");
    expect(text).not.toContain("Sundered Isles");
    expect(text).not.toContain("Classic Filed Homebrew");
  });
});
