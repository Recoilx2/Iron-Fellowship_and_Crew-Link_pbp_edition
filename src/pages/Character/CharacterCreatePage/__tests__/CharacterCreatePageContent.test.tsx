/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { Control } from "react-hook-form";
import type { Form } from "../CharacterCreatePageContent";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));
const createCharacter = vi.hoisted(() =>
  vi.fn(async () => "character-1")
);
const searchParams = vi.hoisted(() => ({
  current: "campaignId=campaign-1",
}));
const listRulesets = vi.hoisted(() => vi.fn());
const useRollerCalls = vi.hoisted(() => ({
  current: [] as Array<string | undefined>,
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(searchParams.current)],
}));
vi.mock("data/rulesetCatalogue", () => ({
  list: listRulesets,
}));
vi.mock("stores/appState/useRoller", () => ({
  useRoller: (campaignId?: string) => {
    useRollerCalls.current.push(campaignId);
    return {
      rollOracleTable: vi.fn(async () => undefined),
      rollStat: vi.fn(),
      rollTrackProgress: vi.fn(),
      rollClockProgression: vi.fn(),
      rollCustomDice: vi.fn(),
    };
  },
}));
vi.mock("hooks/useAppName", () => ({ useAppName: () => "Iron Fellowship" }));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("../hooks/useSyncHomebrewContent", () => ({
  useSyncHomebrewContent: () => {},
}));
const characterDetailsProps = vi.hoisted(() => ({
  current: null as { campaignId?: string } | null,
}));
vi.mock("../components/CharacterDetails", async () => {
  const { useRoller } = await import("stores/appState/useRoller");
  return {
    CharacterDetails: (props: { campaignId?: string }) => {
      characterDetailsProps.current = props;
      // Exercise the real wiring: CharacterDetails passes its campaignId
      // to useRoller, which is what makes the name roll respect the
      // campaign's content filter (#681).
      useRoller(props.campaignId);
      return <div>details-form</div>;
    },
  };
});
vi.mock("../components/ExpansionsAndHomebrew", async () => {
  // Register the expansion map the way the real section does, so a test
  // can tick an expansion into the form and see what a later ruleset
  // switch does to it.
  const { Controller } = await import("react-hook-form");
  type ExpansionsMockProps = {
    control: Control<Form>;
  };
  return {
    ExpansionsAndHomebrew: (props: ExpansionsMockProps) => (
      <Controller
        name={"enabledExpansionMap"}
        control={props.control}
        defaultValue={{}}
        render={({ field }) => (
          <div>
            expansions-form{" "}
            {Object.keys(field.value ?? {})
              .filter((key) => field.value[key])
              .join(",")}
            <button
              type={"button"}
              onClick={() =>
                field.onChange({
                  ...(field.value ?? {}),
                  "starforged-expansion": true,
                })
              }
            >
              Enable Test Expansion
            </button>
          </div>
        )}
      />
    ),
  };
});
vi.mock("../components/Stats", async () => {
  // Register one stat the way the real section does, so submitting the
  // form can read the stats map as it does for a real character.
  const { Controller } = await import("react-hook-form");
  type StatsMockProps = {
    control: Control<Form>;
  };
  return {
    Stats: (props: StatsMockProps) => (
      <div>
        stats-form
        <Controller
          name={"stats.edge"}
          control={props.control}
          defaultValue={2}
          render={({ field }) => <input {...field} />}
        />
      </div>
    ),
  };
});
vi.mock("../components/Assets", async () => {
  // Mirror the real Assets section's form behaviour (a field array the
  // user appends to) so a test can put an asset into the form; the real
  // section's catalogue and dialogs are the boundary this page test
  // does not exercise.
  const { useFieldArray } = await import("react-hook-form");
  type AssetsMockProps = {
    control: Control<Form>;
  };
  return {
    Assets: (props: AssetsMockProps) => {
      const { fields, append } = useFieldArray({
        control: props.control,
        name: "assets",
        keyName: "hook-form-id",
      });
      return (
        <div>
          assets-form {fields.map((field) => field.id).join(",")}
          <button
            type={"button"}
            onClick={() =>
              append({ id: "starship-asset", enabledAbilities: {}, order: 0 })
            }
          >
            Add Test Asset
          </button>
        </div>
      );
    },
  };
});
vi.mock("api-calls/campaign/addCharacterToCampaign", () => ({
  addCharacterToCampaign: vi.fn(async () => {}),
}));

type TestState = {
  auth: { uid: string };
  rules: {
    stats: Record<string, { label: string }>;
    loadedRulesetId: string;
    rulesetLoadError?: string;
    setRuleset: typeof setRuleset;
  };
  characters: { createCharacter: typeof createCharacter };
  campaigns: {
    campaignMap: Record<string, { rulesetId: string }>;
  };
};

const state: TestState = {
  auth: { uid: "me" },
  rules: {
    stats: { edge: { label: "edge" } },
    loadedRulesetId: "classic",
    setRuleset,
  },
  characters: { createCharacter },
  campaigns: {
    campaignMap: { "campaign-1": { rulesetId: "starforged" } },
  },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { CharacterCreatePageContent } from "../CharacterCreatePageContent";

const theme = createTheme();

describe("CharacterCreatePageContent", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.rules.loadedRulesetId = "classic";
    state.rules.rulesetLoadError = undefined;
    searchParams.current = "campaignId=campaign-1";
    characterDetailsProps.current = null;
    useRollerCalls.current = [];
    vi.clearAllMocks();
  });

  function renderPage() {
    if (!container) {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
    }
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CharacterCreatePageContent />
        </ThemeProvider>
      );
    });
    return container;
  }

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  describe("in a campaign", () => {
    it("does not build the form from a previously loaded ruleset until the campaign's ruleset load settles", async () => {
      const view = renderPage();
      await settle();

      expect(setRuleset).toHaveBeenCalledWith("starforged");
      // The store still holds a previously loaded ruleset, so no part of
      // the form may be built against it yet.
      expect(view.textContent).not.toContain("stats-form");
      expect(view.textContent).not.toContain("assets-form");
      expect(view.textContent).not.toContain("details-form");
      expect(view.textContent).toContain("Loading");
      expect(view.textContent).not.toContain("Create Character");

      // The load lands in the store: the form now builds, against the
      // campaign's ruleset.
      state.rules.loadedRulesetId = "starforged";
      renderPage();
      await settle();

      expect(view.textContent).toContain("stats-form");
      expect(view.textContent).toContain("assets-form");
      expect(view.textContent).toContain("Create Character");
    });

    it("enables Create Character for a campaign character once the campaign's ruleset loads, with no catalogue read", async () => {
      const view = renderPage();
      await settle();

      state.rules.loadedRulesetId = "starforged";
      renderPage();
      await settle();

      expect(listRulesets).not.toHaveBeenCalled();
      const createButton = Array.from(view.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Create Character")
      ) as HTMLButtonElement | undefined;
      expect(createButton?.disabled).toBe(false);
    });

    it("passes the campaign id through CharacterDetails to useRoller so name rolls use its content filter (#681)", async () => {
      state.rules.loadedRulesetId = "starforged";
      const view = renderPage();
      await settle();

      expect(view.textContent).toContain("details-form");
      // The create page opened from a campaign passes that campaign's id
      // down to CharacterDetails, which passes it to useRoller. The
      // roller's filter then comes from the campaign in the URL, not
      // the (unset) current campaign (#681).
      expect(characterDetailsProps.current?.campaignId).toBe("campaign-1");
      expect(useRollerCalls.current).toContain("campaign-1");
    });

    it("shows a failure and a retry when the campaign's ruleset load fails", async () => {
      setRuleset.mockRejectedValueOnce(new Error("ruleset load failed"));

      const view = renderPage();
      await settle();

      expect(view.textContent).toContain(
        "Could not load this campaign's ruleset."
      );
      expect(view.textContent).not.toContain("stats-form");
      expect(setRuleset).toHaveBeenCalledTimes(1);

      const retry = Array.from(view.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Retry")
      );
      expect(retry).toBeDefined();
      act(() => {
        retry?.click();
      });
      await settle();

      expect(setRuleset).toHaveBeenCalledTimes(2);
      expect(view.textContent).not.toContain(
        "Could not load this campaign's ruleset."
      );
    });

    it("shows the catalogue's missing-file message when that is why the load failed (#298)", async () => {
      setRuleset.mockRejectedValueOnce(new Error("load failed"));
      state.rules.rulesetLoadError =
        "Ruleset frontier (Frontier Ruleset) cannot be loaded: this ruleset's file is missing on the server";

      const view = renderPage();
      await settle();

      expect(view.textContent).toContain("file is missing on the server");
      expect(view.textContent).not.toContain("stats-form");
    });

  });

  describe("on its own (a lone character)", () => {
    it("passes no campaign id to CharacterDetails or useRoller for a lone character (#681)", async () => {
      searchParams.current = "";
      listRulesets.mockResolvedValue([
        {
          id: "classic",
          name: "Ironsworn",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
      ]);
      state.rules.loadedRulesetId = "classic";

      const view = renderPage();
      await settle();

      expect(view.textContent).toContain("details-form");
      expect(characterDetailsProps.current?.campaignId).toBeUndefined();
      expect(useRollerCalls.current).toContain(undefined);
      expect(useRollerCalls.current).not.toContain("campaign-1");
    });

    it("offers the catalogue rulesets for a lone character and loads the pick (#302)", async () => {
      searchParams.current = "";
      listRulesets.mockResolvedValue([
        {
          id: "classic",
          name: "Ironsworn",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
        {
          id: "starforged",
          name: "Starforged",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
        {
          id: "frontier",
          name: "Frontier",
          source: "mounted",
          hasRow: false,
          creator: null,
        },
      ]);

      const view = renderPage();
      await settle();

      expect(listRulesets).toHaveBeenCalled();
      expect(view.textContent).toContain("Ironsworn");
      expect(view.textContent).toContain("stats-form");

      const picker = view.querySelector('[role="combobox"]');
      expect(picker).not.toBeNull();
      act(() => {
        picker?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });
      await settle();

      expect(document.body.textContent).toContain("Starforged");
      expect(document.body.textContent).not.toContain("Frontier");
      const option = Array.from(
        document.body.querySelectorAll('[role="option"]')
      ).find((element) => element.textContent?.trim() === "Starforged");
      expect(option).toBeDefined();

      act(() => {
        option?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await settle();

      // The picked ruleset loads before the form builds against it again.
      expect(setRuleset).toHaveBeenCalledWith("starforged");
      expect(view.textContent).not.toContain("stats-form");
      expect(view.textContent).toContain("Loading");

      state.rules.loadedRulesetId = "starforged";
      renderPage();
      await settle();

      expect(view.textContent).toContain("stats-form");
      expect(view.textContent).toContain("Starforged");
    });

    it("disables Create Character until the ruleset catalogue settles, then enables it", async () => {
      searchParams.current = "";
      let resolveList: (entries: unknown[]) => void = () => {};
      listRulesets.mockReturnValue(
        new Promise((resolve) => {
          resolveList = resolve as (entries: unknown[]) => void;
        })
      );

      const view = renderPage();
      await settle();

      const createButton = Array.from(view.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Create Character")
      ) as HTMLButtonElement | undefined;
      expect(createButton?.disabled).toBe(true);

      await act(async () => {
        resolveList([
          {
            id: "classic",
            name: "Ironsworn",
            source: "built-in",
            hasRow: true,
            creator: null,
          },
        ]);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(createButton?.disabled).toBe(false);
    });

    it("shows an error and disables Create for a lone character when the catalogue read fails (#302)", async () => {
      searchParams.current = "";
      listRulesets.mockRejectedValue(new Error("rulesets request failed: boom"));

      const view = renderPage();
      await settle();

      expect(listRulesets).toHaveBeenCalled();
      expect(view.textContent).toContain("Error loading your rulesets.");
      const createButton = Array.from(view.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Create Character")
      ) as HTMLButtonElement | undefined;
      expect(createButton?.disabled).toBe(true);
    });

    it("keeps the picker in the failure branch so a lone user can choose another ruleset (#302)", async () => {
      searchParams.current = "";
      listRulesets.mockResolvedValue([
        {
          id: "classic",
          name: "Ironsworn",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
        {
          id: "starforged",
          name: "Starforged",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
        {
          id: "frontier",
          name: "Frontier",
          source: "mounted",
          hasRow: true,
          creator: null,
        },
      ]);
      // The picked ruleset's file is missing on the server: its load fails.
      setRuleset.mockRejectedValueOnce(new Error("ruleset load failed"));

      const view = renderPage();
      await settle();
      expect(view.textContent).toContain("stats-form");

      async function pickRuleset(name: string) {
        const picker = view.querySelector('[role="combobox"]');
        expect(picker).not.toBeNull();
        act(() => {
          picker?.dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true })
          );
        });
        await settle();
        const option = Array.from(
          document.body.querySelectorAll('[role="option"]')
        ).find((element) => element.textContent?.trim() === name);
        expect(option).toBeDefined();
        act(() => {
          option?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        await settle();
      }

      await pickRuleset("Frontier");

      expect(setRuleset).toHaveBeenCalledWith("frontier");
      expect(view.textContent).toContain("Could not load this ruleset.");
      expect(view.textContent).not.toContain("stats-form");
      // The picker is still there, on the failed pick, not just Retry.
      expect(view.querySelector('[role="combobox"]')).not.toBeNull();
      expect(view.textContent).toContain("Frontier");

      await pickRuleset("Starforged");

      // The new pick loads: the failure clears and the form waits for it.
      expect(setRuleset).toHaveBeenCalledWith("starforged");
      expect(view.textContent).not.toContain("Could not load this ruleset.");
      expect(view.textContent).not.toContain("stats-form");
      expect(view.textContent).toContain("Loading");

      state.rules.loadedRulesetId = "starforged";
      renderPage();
      await settle();

      expect(view.textContent).toContain("stats-form");
    });

    it("drops assets and expansions chosen under the previous ruleset when a lone character switches ruleset (#302)", async () => {
      searchParams.current = "";
      listRulesets.mockResolvedValue([
        {
          id: "classic",
          name: "Ironsworn",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
        {
          id: "starforged",
          name: "Starforged",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
      ]);

      const view = renderPage();
      await settle();
      expect(view.textContent).toContain("assets-form");

      async function pickRuleset(name: string) {
        const picker = view.querySelector('[role="combobox"]');
        expect(picker).not.toBeNull();
        act(() => {
          picker?.dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true })
          );
        });
        await settle();
        const option = Array.from(
          document.body.querySelectorAll('[role="option"]')
        ).find((element) => element.textContent?.trim() === name);
        expect(option).toBeDefined();
        act(() => {
          option?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        await settle();
      }

      // Pick Starforged and choose one of its assets.
      await pickRuleset("Starforged");
      state.rules.loadedRulesetId = "starforged";
      renderPage();
      await settle();

      const addAsset = Array.from(view.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Add Test Asset")
      );
      expect(addAsset).toBeDefined();
      act(() => {
        addAsset?.click();
      });
      await settle();
      expect(view.textContent).toContain("starship-asset");

      const enableExpansion = Array.from(view.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Enable Test Expansion")
      );
      expect(enableExpansion).toBeDefined();
      act(() => {
        enableExpansion?.click();
      });
      await settle();
      expect(view.textContent).toContain("starforged-expansion");

      // Switch back to Ironsworn: the Starship asset and the Starforged
      // expansion belong to the previous ruleset, so neither may show
      // nor be submitted with the character.
      await pickRuleset("Ironsworn");
      state.rules.loadedRulesetId = "classic";
      renderPage();
      await settle();

      expect(view.textContent).not.toContain("starship-asset");
      expect(view.textContent).not.toContain("starforged-expansion");

      const createButton = Array.from(view.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Create Character")
      );
      expect(createButton).toBeDefined();
      act(() => {
        createButton?.click();
      });
      await settle();

      expect(createCharacter).toHaveBeenCalledTimes(1);
      const submittedArgs = createCharacter.mock.calls as unknown[][];
      expect(submittedArgs[0]?.[2]).toEqual([]);
      expect(submittedArgs[0]?.[4]).toEqual([]);
      expect(submittedArgs[0]?.[5]).toBe("classic");
    });
  });
});
