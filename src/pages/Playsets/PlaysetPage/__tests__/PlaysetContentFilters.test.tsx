/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The suggested-ruleset name lookup reads the ruleset catalogue
// through this hook; this suite proves the section's words and
// presets, so the hook answers with the built-ins plus a user
// ruleset with no presets.
vi.mock("hooks/useRulesetCatalogue", () => ({
  useRulesetCatalogue: () => ({
    entries: [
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
        id: "saltmere-rules",
        name: "Saltmere rules",
        source: "user",
        hasRow: true,
        creator: "me",
      },
    ],
    loadFailed: false,
    loadFailureRef: null,
    pickedId: "classic",
    setPickedId: vi.fn(),
  }),
}));

import { PlaysetContentFilters } from "../PlaysetContentFilters";
import type { PlaysetContentFilter } from "api-calls/playsets/_getRef";

const theme = createTheme();

const EXPLANATION =
  "Content filters hide moves, oracle tables and assets from campaigns started from this adventure, such as supernatural assets in a grounded game. They only change what can be picked: nobody loses anything they already have.";

describe("PlaysetContentFilters", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function renderSection(props: {
    contentFilter?: PlaysetContentFilter;
    suggestedRulesetId?: string | null;
    onSave?: (contentFilter: PlaysetContentFilter) => void;
  }) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetContentFilters
            contentFilter={props.contentFilter ?? {}}
            suggestedRulesetId={props.suggestedRulesetId ?? null}
            onSave={props.onSave ?? (() => {})}
          />
        </ThemeProvider>
      );
    });
    return container;
  }

  function radioLabels(view: HTMLElement): string[] {
    return [...view.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
      .map((input) => {
        const label = input.closest("label");
        return label?.textContent?.trim() ?? "";
      })
      .filter(Boolean);
  }

  function buttonByText(view: HTMLElement, text: string): HTMLButtonElement {
    const button = [...view.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith(text)
    ) as HTMLButtonElement | undefined;
    expect(button).not.toBeUndefined();
    return button!;
  }

  function click(element: HTMLElement) {
    act(() => {
      element.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
  }

  function rulesField(view: HTMLElement): HTMLTextAreaElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((l) => l.textContent === "Content filter rules");
    if (!match) {
      return null;
    }
    const id = match.htmlFor;
    return id
      ? (view.querySelector(`[id='${id}']`) as HTMLTextAreaElement | null)
      : (match.parentElement?.querySelector("textarea") ?? null);
  }

  it("puts the explanation first, shows only the suggested ruleset's presets, and hides the rule field until Advanced opens (#747)", () => {
    const view = renderSection({ suggestedRulesetId: "starforged" });
    const text = view.textContent ?? "";

    // Order: heading, explanation, presets, Advanced, Save.
    const heading = text.indexOf("Content filters");
    const explanation = text.indexOf(EXPLANATION);
    const firstPreset = text.indexOf("No preset");
    const advanced = text.indexOf("Advanced");
    const save = text.indexOf("Save content filters");
    expect(heading).toBeGreaterThanOrEqual(0);
    expect(explanation).toBeGreaterThan(heading);
    expect(firstPreset).toBeGreaterThan(explanation);
    expect(advanced).toBeGreaterThan(firstPreset);
    expect(save).toBeGreaterThan(advanced);

    // The presets Starforged offers (presetsFor): its own two plus
    // its Sundered Isles expansion's recommended preset.
    expect(radioLabels(view)).toEqual([
      "No preset",
      "Recommended for Sundered Isles",
      "No supernatural",
      "No technological",
    ]);

    // No rule syntax on show until Advanced is opened.
    expect(rulesField(view)).toBeNull();
    expect(text).not.toContain("!asset:** [starforged.supernatural=true]");

    click(buttonByText(view, "Advanced"));

    expect(rulesField(view)).not.toBeNull();
    expect(view.textContent).toContain(
      "!asset:** [starforged.supernatural=true]"
    );
    expect(view.textContent).toContain("hides every supernatural asset");
    expect(view.textContent).toContain("hides every technological oracle table");
    expect(view.textContent).toContain("hides every Starforged asset");
  });

  it("shows every preset grouped by ruleset when no ruleset is suggested (#747)", () => {
    const view = renderSection({ suggestedRulesetId: null });

    expect(radioLabels(view)).toEqual([
      "No preset",
      "Recommended for Sundered Isles",
      "No supernatural",
      "No technological",
    ]);
    expect(view.textContent).toContain("Sundered Isles");
    expect(view.textContent).toContain("Starforged");
    expect(view.textContent).toContain(EXPLANATION);
  });

  it("says plainly when the suggested ruleset has no presets (#747)", () => {
    const view = renderSection({ suggestedRulesetId: "saltmere-rules" });

    expect(view.textContent).toContain(
      "Saltmere rules has no presets. You can write your own rules under Advanced."
    );
    expect(radioLabels(view)).toEqual(["No preset"]);
    // The way to write their own rules is still there, one click away.
    expect(rulesField(view)).toBeNull();
    click(buttonByText(view, "Advanced"));
    expect(rulesField(view)).not.toBeNull();
  });

  it("shows a saved bad line's number and reason without opening Advanced first (#747)", () => {
    const view = renderSection({
      suggestedRulesetId: "starforged",
      contentFilter: { lines: ["not a rule"] },
    });

    expect(rulesField(view)).not.toBeNull();
    expect(view.textContent).toContain(
      'Line 1: expected [!]type:path-glob, got "not a rule"'
    );
  });

  it("keeps Save content filters outlined (#747)", () => {
    const view = renderSection({ suggestedRulesetId: "starforged" });

    const save = buttonByText(view, "Save content filters");
    expect(save.className).toContain("MuiButton-outlined");
    expect(save.className).not.toContain("MuiButton-contained");
  });

  it("drops a saved preset the suggested ruleset does not offer instead of re-saving it invisibly (#747)", () => {
    const onSave = vi.fn();
    const view = renderSection({
      suggestedRulesetId: "classic",
      contentFilter: { presetId: "no-supernatural" },
      onSave,
    });

    // Ironsworn offers no presets: the plain sentence, and the pick
    // reads as no preset.
    expect(view.textContent).toContain(
      "Ironsworn has no presets. You can write your own rules under Advanced."
    );
    const checked = [...view.querySelectorAll<HTMLInputElement>(
      'input[type="radio"]'
    )].filter((input) => input.checked);
    expect(checked).toHaveLength(1);
    expect(checked[0].closest("label")?.textContent?.trim()).toBe("No preset");

    click(buttonByText(view, "Save content filters"));
    expect(onSave).toHaveBeenCalledWith({});
  });

  it("saves the picked preset and the rule lines typed under Advanced (#747)", () => {
    const onSave = vi.fn();
    const view = renderSection({
      suggestedRulesetId: "starforged",
      onSave,
    });

    const supernatural = [...view.querySelectorAll("input")].find(
      (input) => input.value === "no-supernatural"
    ) as HTMLInputElement | undefined;
    expect(supernatural).not.toBeUndefined();
    act(() => {
      supernatural!.click();
    });

    click(buttonByText(view, "Advanced"));
    const field = rulesField(view);
    expect(field).not.toBeNull();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set;
      setter?.call(field, "!asset:** [starforged.supernatural=true]");
      field!.dispatchEvent(new Event("input", { bubbles: true }));
    });

    click(buttonByText(view, "Save content filters"));
    expect(onSave).toHaveBeenCalledWith({
      presetId: "no-supernatural",
      lines: ["!asset:** [starforged.supernatural=true]"],
    });
  });
});
