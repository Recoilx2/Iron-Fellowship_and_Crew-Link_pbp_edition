/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Datasworn } from "@datasworn-community/core";

const updateCurrentWorldTruth = vi.fn().mockResolvedValue(undefined);
const openDialog = vi.fn();

const state = {
  appState: { openDialog },
  worlds: {
    currentWorld: {
      currentWorld: { newTruths: {} },
      updateCurrentWorldTruth,
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

import { TruthCard } from "../TruthCard";
import { TruthChooser } from "../TruthChooser";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const ROWS = [
  "Temporal distortions from a supermassive black hole",
  "Sudden dark matter decay",
  "Superweapon run amok",
];

function truthOption(
  overrides: Partial<Datasworn.TruthOption> = {}
): Datasworn.TruthOption {
  return {
    _id: "truth.option:starforged/cataclysm.0",
    roll: { min: 1, max: 33 },
    summary: "The Sun Plague extinguished the stars in our home galaxy.",
    description: "The anomaly traveled at incredible speeds.",
    quest_starter: "How did this star survive the plague?",
    oracles: {
      sun_plague_cause: {
        _id: "truth.option.oracle_rollable:starforged/cataclysm.0.sun_plague_cause",
        name: "Sun Plague Cause",
        type: "oracle_rollable",
        oracle_type: "table_text",
        dice: "1d100",
        column_labels: { roll: "Roll", text: "Result" },
        rows: ROWS.map((text, index) => ({
          _id: `truth.option.oracle_rollable.row:starforged/cataclysm.0.sun_plague_cause.${index}`,
          roll: { min: index * 25 + 1, max: (index + 1) * 25 },
          text,
        })),
      },
    },
    ...overrides,
  };
}

function truth(options: Datasworn.TruthOption[]): Datasworn.Truth {
  return {
    _id: "truth:starforged/cataclysm",
    name: "Cataclysm",
    type: "truth",
    dice: "1d100",
    _source: {
      title: "Ironsworn: Starforged Rulebook",
      url: "https://ironswornrpg.com",
      license: "https://creativecommons.org/licenses/by/4.0",
      date: "2022-05-06",
      authors: [{ name: "Shawn Tomkin" }],
    },
    options,
  };
}

describe("truth sub-options", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render(node: ReactNode) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(node);
    });
    return container;
  }

  function radios(view: HTMLElement): HTMLInputElement[] {
    return Array.from(view.querySelectorAll('input[type="radio"]'));
  }

  it("lists a truth option's sub-table rows and stores the picked index", () => {
    const option = truthOption();
    const view = render(
      <TruthChooser truthKey="cataclysm" truth={truth([option])} />
    );

    const choices = radios(view);
    expect(choices.map((radio) => radio.value)).toEqual(["0", "1", "2"]);
    // Nothing is selected yet, so the choices are disabled.
    expect(choices.every((radio) => radio.disabled)).toBe(true);

    // Selecting the option enables its rows.
    act(() => {
      view
        .querySelector("button")
        ?.click();
    });
    expect(updateCurrentWorldTruth).toHaveBeenCalledWith("cataclysm", {
      selectedTruthOptionIndex: 0,
      selectedSubItemIndex: null,
    });
    expect(radios(view).every((radio) => radio.disabled)).toBe(false);

    // Picking a row stores its index.
    act(() => {
      radios(view)[1].click();
    });
    expect(updateCurrentWorldTruth).toHaveBeenLastCalledWith("cataclysm", {
      selectedTruthOptionIndex: 0,
      selectedSubItemIndex: 1,
    });
    expect(radios(view)[1].checked).toBe(true);
  });

  it("shows the chosen row on the read-only card", () => {
    const view = render(
      <TruthCard
        truthKey="cataclysm"
        truth={truth([truthOption()])}
        truthOption={truthOption()}
        selected
        selectedSubItemIndex={1}
        canEdit={false}
      />
    );

    expect(view.textContent).toContain("Sudden dark matter decay");
    expect(radios(view)).toHaveLength(0);
  });

  it("leaves an option without a sub-table as it was", () => {
    const plain = truthOption({ oracles: {} });
    const view = render(
      <TruthCard
        truthKey="cataclysm"
        truth={truth([plain])}
        truthOption={plain}
        selected
        canEdit={false}
      />
    );

    expect(radios(view)).toHaveLength(0);
  });
});
